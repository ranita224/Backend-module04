import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import pg from 'pg';
import { SCHEMA_SQL } from './schema.js';

/** PostgreSQL error code for "unique constraint violated". */
export const PG_UNIQUE_VIOLATION = '23505';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for strings PostgreSQL will accept in a uuid column (anything else would throw a 500). */
export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && UUID_RE.test(value);

export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === PG_UNIQUE_VIOLATION
  );
}

/** Creates the tables if they do not exist yet. Idempotent. */
export async function applySchema(
  db: Pick<pg.Pool, 'query'> | pg.PoolClient,
): Promise<void> {
  await db.query(SCHEMA_SQL);
}

/**
 * One connection pool for the whole app. Every query is PARAMETERISED ($1, $2, ...):
 * values are sent separately from the SQL text, which is what prevents SQL injection.
 */
@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  readonly pool: pg.Pool;

  constructor(config: ConfigService) {
    this.pool = new pg.Pool({
      connectionString: config.getOrThrow<string>('DATABASE_URL'),
      max: config.getOrThrow<number>('DATABASE_POOL_MAX'),
      ssl: config.get<boolean>('DATABASE_SSL')
        ? { rejectUnauthorized: false }
        : undefined,
    });
    // An idle client that errors (e.g. the server restarts) must not crash the process.
    this.pool.on('error', (error) =>
      this.logger.error(`Idle PostgreSQL client error: ${error.message}`),
    );
  }

  async onModuleInit(): Promise<void> {
    try {
      await applySchema(this.pool);
    } catch (error) {
      this.logger.error(
        `Cannot reach PostgreSQL (check DATABASE_URL in .env and that the server is running): ${(error as Error).message}`,
      );
      throw error;
    }
    this.logger.log('PostgreSQL connected, schema is up to date');
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }

  /** Run one query and return its rows. Pass `client` to run inside a transaction. */
  async query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    text: string,
    params: unknown[] = [],
    client?: pg.PoolClient,
  ): Promise<R[]> {
    const result = await (client ?? this.pool).query<R>(text, params);
    return result.rows;
  }

  /**
   * Run several queries as ONE all-or-nothing unit.
   * If `work` throws, everything it did is rolled back.
   */
  async transaction<T>(
    work: (client: pg.PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
