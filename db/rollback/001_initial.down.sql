-- DESTRUCTIVE. Only for a disposable database (local/CI). Never run against staging/production:
-- if a deploy fails, take the app down and KEEP the tables.
-- Usage (manual, on purpose): psql "$DISPOSABLE_DATABASE_URL" -f db/rollback/001_initial.down.sql
BEGIN;
DROP TABLE IF EXISTS seizures;
DROP TABLE IF EXISTS users;
DELETE FROM schema_migrations WHERE version = '001_initial';
COMMIT;
