# epilepsy-tracker

Diario privado de crisis epilépticas (MVP). Una persona crea su cuenta, inicia sesión y pulsa
«Registrar crisis ahora» sin rellenar nada; opcionalmente añade detalles. Cada cuenta solo ve y
escribe sus propios registros.

Stack: Next.js 15 (App Router, runtime Node para auth/SQL) · TypeScript estricto · Auth.js v5
(Credentials, JWT cifrado) · bcryptjs · PostgreSQL con postgres.js · Zod · Tailwind CSS 4 ·
Upstash Ratelimit · Vitest · Playwright.

## Requisitos

- Node.js ≥ 22.12, pnpm 10 (`corepack enable`)
- PostgreSQL ≥ 13 (se usa `gen_random_uuid()`)

## Puesta en marcha local

```bash
pnpm install
cp .env.example .env          # rellenar; ver comentarios en el archivo
# secretos: openssl rand -base64 48   (uno distinto para SESSION_SECRET y RATE_LIMIT_KEY_SECRET)
pnpm db:migrate               # crea/actualiza el esquema (idempotente)
pnpm dev                      # http://localhost:3000 (APP_URL debe coincidir con el origen)
```

En local, `RATE_LIMIT_BACKEND=memory` y `TRUSTED_IP_HEADER` vacío son válidos. En
`APP_ENV=staging|production` la app **no arranca** sin Upstash, sin `https` en `APP_URL` o sin
`TRUSTED_IP_HEADER` (validación en `instrumentation.ts`).

## Variables de entorno

| Variable | Descripción |
| --- | --- |
| `APP_ENV` | `development` \| `test` \| `staging` \| `production`. También separa las claves de Redis. |
| `APP_URL` | Origen canónico (https en staging/producción). Auth.js se fija a este origen; los POST propios exigen `Origin` idéntico. |
| `SESSION_SECRET` | ≥ 32 bytes aleatorios. Se pasa explícitamente a Auth.js (cifra el JWT). |
| `RATE_LIMIT_KEY_SECRET` | ≥ 32 bytes aleatorios, distinto del anterior. Clave HMAC de los identificadores del limitador. |
| `POSTGRES_HOST/PORT/DB/USER/PASSWORD` | Rol de aplicación (solo DML en staging/producción). |
| `POSTGRES_POOL_MAX` | Tamaño del pool (por defecto 10). `POSTGRES_SSL=require` para TLS. |
| `MIGRATION_POSTGRES_USER/PASSWORD` | Rol con DDL usado solo por `pnpm db:migrate` (obligatorio en staging/producción). |
| `RATE_LIMIT_BACKEND` | `upstash` (obligatorio en staging/producción) o `memory` (solo dev/test). |
| `UPSTASH_REDIS_REST_URL/TOKEN` | Base de datos Upstash; usar una distinta por entorno. |
| `TRUSTED_IP_HEADER` | Única fuente de IP: la cabecera que el proxy **sobrescribe** (p. ej. `x-real-ip`). |

## Scripts

| Comando | Qué hace |
| --- | --- |
| `pnpm dev` / `pnpm build` / `pnpm start` | Next.js |
| `pnpm db:migrate` | Aplica `db/migrations/*.sql` pendientes en transacción con bloqueo (comando de despliegue, nunca ruta web) |
| `pnpm lint` / `pnpm typecheck` | ESLint / `tsc --noEmit` |
| `pnpm test:unit` | Vitest unitario (sin red ni DB) |
| `pnpm test:integration` | Vitest contra PostgreSQL real; **borra** el esquema de una DB cuyo nombre termine en `_test` (por defecto `epilepsy_tracker_test`, configurable con `TEST_POSTGRES_DB`) |
| `pnpm test:e2e` | Playwright contra `next start` en `127.0.0.1:3310` (requiere `pnpm build` antes) y la DB `epilepsy_tracker_e2e` (configurable con `E2E_POSTGRES_DB`, puerto con `E2E_PORT`) |

Las pruebas de integración/E2E leen `POSTGRES_HOST/PORT/USER/PASSWORD` del entorno. Ejemplo:

```bash
createdb epilepsy_tracker_test && createdb epilepsy_tracker_e2e
export POSTGRES_HOST=127.0.0.1 POSTGRES_PORT=5432 POSTGRES_USER=... POSTGRES_PASSWORD=...
pnpm test:integration
pnpm build && pnpm test:e2e
```

Prueba opcional contra un Upstash **aislado** (nunca el de producción): definir
`UPSTASH_SMOKE_REDIS_REST_URL` y `UPSTASH_SMOKE_REDIS_REST_TOKEN` y ejecutar
`pnpm test:integration`; sin ellas se omite.

## Despliegue y seguridad

Ver [docs/deploy.md](docs/deploy.md): proxy y fuente de IP, roles de PostgreSQL, migraciones,
backup, comprobaciones de staging y riesgos residuales.
