import { applyTestEnv } from '../support/env'
import { DB_ENV } from './db-env'

applyTestEnv({ ...DB_ENV, POSTGRES_POOL_MAX: '20' })
