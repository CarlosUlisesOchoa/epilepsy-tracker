# Despliegue (QA privada) y notas de seguridad

Primera iteración: QA privada con cuentas sintéticas. Sin email, recuperación de contraseña,
edición ni borrado.

## Proxy inverso y fuente de IP

Referencia: **Traefik** delante del contenedor en el VPS (como el resto de proyectos del
servidor). Requisitos:

1. El contenedor de la app **no publica puertos** al exterior; solo Traefik lo alcanza por la
   red interna de Docker. Así nadie puede enviar cabeceras falsas saltándose el proxy.
2. El entrypoint de Traefik **no** confía en cabeceras reenviadas de internet: sin
   `forwardedHeaders.insecure` y sin `forwardedHeaders.trustedIPs` que cubran clientes. Con esa
   configuración Traefik elimina `X-Forwarded-*`/`X-Real-Ip` entrantes y escribe `X-Real-Ip`
   con la IP del socket del cliente.
3. `TRUSTED_IP_HEADER=x-real-ip`. La app lee **solo** esa cabecera; nunca interpreta
   `X-Forwarded-For`. Si falta o no es una IP válida, las rutas de autenticación responden 503
   (la petición no vino por el proxy).
4. Si en el futuro se añade una CDN delante de Traefik, cambiar a la cabecera que esa CDN
   sobrescribe (p. ej. `CF-Connecting-IP`) y aceptar tráfico solo desde sus rangos.

> **Bloqueante antes de desplegar:** verificar en staging que una petición enviada desde fuera
> con `X-Real-Ip: 1.2.3.4` llega a la app con la IP real del cliente (la cabecera se
> sobrescribe). Si no se cumple, los límites por IP y por par se pueden falsear.

`APP_URL` es el origen canónico https. Auth.js se fija a él (`AUTH_URL` se deriva de
`APP_URL`), por lo que no deriva URLs de `Host`/`X-Forwarded-Host`.

## PostgreSQL

- Rol de migración (DDL) separado del rol de la app. Ejemplo (adaptar nombres):

  ```sql
  CREATE ROLE epilepsy_migrator LOGIN PASSWORD '...';
  CREATE ROLE epilepsy_app LOGIN PASSWORD '...';
  GRANT CONNECT ON DATABASE epilepsy_tracker TO epilepsy_app, epilepsy_migrator;
  GRANT USAGE, CREATE ON SCHEMA public TO epilepsy_migrator;
  GRANT USAGE ON SCHEMA public TO epilepsy_app;
  -- tras la primera migración (ejecutada como epilepsy_migrator):
  GRANT SELECT, INSERT, UPDATE ON users TO epilepsy_app;
  GRANT SELECT, INSERT ON seizures TO epilepsy_app;
  ALTER DEFAULT PRIVILEGES FOR ROLE epilepsy_migrator IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE ON TABLES TO epilepsy_app;
  ```

  (`schema_migrations` no necesita permisos para la app.)
- `pnpm db:migrate` con `MIGRATION_POSTGRES_USER/PASSWORD`. Cada archivo se aplica en una
  transacción con `pg_advisory_xact_lock` + `LOCK TABLE schema_migrations`; ejecuciones
  concurrentes esperan y la repetición no cambia nada.
- Orden: aplicar primero en una DB limpia; en staging ejecutar **dos veces** y comprobar que la
  segunda imprime `up to date, nothing to apply`.
- Si falla el despliegue: retirar la app y **conservar las tablas**. El down destructivo
  (`db/rollback/001_initial.down.sql`) solo se usa en una DB descartable.
- Antes de datos reales: backup cifrado y ensayo de restauración.

## Upstash

- Una base de datos por entorno; claves con prefijo `epilepsy:<APP_ENV>:<operación>`.
- Identificadores: HMAC-SHA256 (`RATE_LIMIT_KEY_SECRET`) de la IP o del par IP+email
  canónico, codificados como array JSON (delimitación inequívoca). Ni IPs ni emails en Redis.
- Límites (cada intento cuenta, no solo los fallidos):

  | Operación | Límite |
  | --- | --- |
  | login por IP | 30 / 15 min |
  | login por par IP+email | 5 / 15 min |
  | alta por IP | 5 / h |
  | alta por par IP+email | 3 / h |

- El login se limita en `POST /api/auth/callback/credentials` **antes** de bcrypt; es la única
  vía de credenciales. La ruta decide por la acción tal como la interpreta Auth.js (ignorando
  barras extra); cualquier otro POST bajo `/api/auth` que no sea `signout` → 404. El límite por
  IP se aplica incluso a cuerpos inválidos. No hay bloqueo global por email.
- El callback solo acepta `application/x-www-form-urlencoded` (exacto; cualquier mención de
  JSON → 415) y rechaza `email`/`password`/`csrfToken` repetidos (400). El email del cubo por par
  se obtiene con el mismo parseo que Auth.js (`Object.fromEntries(new URLSearchParams(body))`),
  y se reenvía a Auth.js exactamente ese texto (sin `Content-Length` original).
- Superar un cubo → 429 + `Retry-After` (segundos) y mensaje en español (JSON compatible con el
  cliente de Auth.js: `{ url, error, message }`).
- Error o timeout de Redis (incluido `success: true, reason: "timeout"` del SDK) → 503: ni
  sesión ni alta. Guardar/listar crisis con sesión válida **no** depende de Redis.

## Sesión

- JWT cifrado (JWE) de Auth.js con `sub`, versión de sesión y hora de autenticación; sin email
  ni datos clínicos. Vencimiento absoluto de 8 h desde la autenticación.
- En cada lectura/escritura (Node): firma/expiración (Auth.js), existencia del usuario y versión.
- Cookie de sesión: HttpOnly, `Secure` (y prefijo `__Secure-`) cuando `APP_URL` es https,
  SameSite=Lax, Path=/, sin Domain. Nada en localStorage.
- Logout: `POST /api/auth/signout` con `Origin` idéntico a `APP_URL` (403 si no) y el
  `csrfToken` validado contra la cookie `authjs.csrf-token` con la misma comprobación de hash
  que Auth.js, **antes** de tocar nada (token ausente/incorrecto → 403 sin revocar). Nuestro
  handler incrementa `session_version` **antes** de que Auth.js borre
  la cookie (cierra todas las sesiones, incluso cookies copiadas antes del logout). Si la
  actualización falla responde 500, no borra la cookie y la interfaz muestra «No se pudo cerrar
  la sesión. Inténtalo de nuevo.» (no se usa `events.signOut`, cuyos errores Auth.js ignora).
- Middleware: solo redirección de navegación (no es frontera de seguridad).

## Comprobaciones pendientes en staging (no verificables en CI)

- [ ] `pnpm db:migrate` dos veces con el rol de migración; la app con rol DML.
- [ ] Respuesta idéntica para alta nueva/duplicada; login desconocido/incorrecto indistinguible
      (contenido y latencia aproximada con bcrypt coste 12 en el VPS).
- [ ] Con Upstash real: 6.º intento del mismo par en 15 min → 429, otro par no afectado; cubos
      IP de login/alta; recuperación tras la ventana.
- [ ] Redis caído/timeout (p. ej. token inválido o URL bloqueada) → 503 en login/alta; el diario
      con sesión existente sigue funcionando.
- [ ] **Bloqueante:** `X-Real-Ip` enviada desde fuera es sobrescrita por el proxy (ver arriba).
- [ ] POST de otro origen rechazado; cookie con `Secure`/`__Secure-` en https; cookie
      capturada antes del logout o expirada → 401.
- [ ] Logs del contenedor y del proxy sin emails, IPs crudas, contraseñas, cookies, cuerpos ni
      datos de crisis (los access logs del proxy registran IPs: configurar su retención/anonimizado).
- [ ] Medir latencia/capacidad de bcrypt coste 12 en el VPS.

## Riesgos residuales conocidos

- Ataques distribuidos (muchas IPs) contra una cuenta: el límite por par IP+email no los
  frena; se acepta en este MVP (sin bloqueo global para no permitir bloquear cuentas ajenas).
- IPv6: cada dirección es un cubo distinto; un atacante con un /64 puede rotar direcciones.
- Logout cierra todas las sesiones del usuario (decisión del MVP).
