/** Integration DB settings: a dedicated, disposable database (default: epilepsy_tracker_test). */
export const DB_ENV = {
  POSTGRES_HOST: process.env.POSTGRES_HOST ?? '127.0.0.1',
  POSTGRES_PORT: process.env.POSTGRES_PORT ?? '5432',
  POSTGRES_DB: process.env.TEST_POSTGRES_DB ?? 'epilepsy_tracker_test',
  POSTGRES_USER: process.env.POSTGRES_USER ?? 'postgres',
  POSTGRES_PASSWORD: process.env.POSTGRES_PASSWORD ?? '',
}

export function assertDisposable(db: string) {
  if (!/_test$/.test(db)) {
    throw new Error(`Refusing to reset database "${db}": integration tests only run on a *_test database`)
  }
}
