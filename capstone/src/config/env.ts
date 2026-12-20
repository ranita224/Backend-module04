/**
 * Validates and normalises environment variables ONCE, at startup.
 * If something is missing or weak the app refuses to boot (fail fast) instead of
 * running with an insecure default.
 */
export interface AppEnv {
  NODE_ENV: 'development' | 'production' | 'test';
  PORT: number;
  DATABASE_URL: string;
  DATABASE_POOL_MAX: number;
  DATABASE_SSL: boolean;
  JWT_ACCESS_SECRET: string;
  JWT_REFRESH_SECRET: string;
  JWT_ACCESS_TTL_SECONDS: number;
  JWT_REFRESH_TTL_SECONDS: number;
  BCRYPT_ROUNDS: number;
  CORS_ORIGINS: string;
  THROTTLE_TTL_MS: number;
  THROTTLE_LIMIT: number;
  AUTH_THROTTLE_LIMIT: number;
  AI_THROTTLE_LIMIT: number;
  AI_MODE: 'live' | 'mock';
  AI_API_KEY: string;
  AI_MODEL: string;
  AI_TIMEOUT_MS: number;
  UPLOAD_DIR: string;
  SWAGGER_ENABLED: boolean;
  SEED_DEMO_DATA: boolean;
  SEED_PASSWORD: string;
}

const MIN_SECRET_LENGTH = 32;

function readInt(
  raw: Record<string, unknown>,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = raw[key];
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${key} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

function readString(
  raw: Record<string, unknown>,
  key: string,
  fallback: string,
): string {
  const value = raw[key];
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function readBool(
  raw: Record<string, unknown>,
  key: string,
  fallback: boolean,
): boolean {
  const value = raw[key];
  if (value === undefined || value === '') return fallback;
  return String(value).toLowerCase() === 'true';
}

function readDatabaseUrl(raw: Record<string, unknown>): string {
  const value = raw['DATABASE_URL'];
  if (typeof value !== 'string' || !/^postgres(ql)?:\/\//.test(value)) {
    throw new Error(
      'DATABASE_URL is required and must look like ' +
        'postgresql://USER:PASSWORD@localhost:5432/DATABASE_NAME',
    );
  }
  return value;
}

function readSecret(raw: Record<string, unknown>, key: string): string {
  const value = raw[key];
  if (typeof value !== 'string' || value.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `${key} is required and must be at least ${MIN_SECRET_LENGTH} characters. ` +
        "Generate one with: node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\"",
    );
  }
  return value;
}

export function validateEnv(raw: Record<string, unknown>): AppEnv {
  const nodeEnv = readString(raw, 'NODE_ENV', 'development');
  if (!['development', 'production', 'test'].includes(nodeEnv)) {
    throw new Error('NODE_ENV must be development, production or test');
  }

  const accessSecret = readSecret(raw, 'JWT_ACCESS_SECRET');
  const refreshSecret = readSecret(raw, 'JWT_REFRESH_SECRET');
  if (accessSecret === refreshSecret) {
    throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ');
  }
  // .env.example ships dev-only placeholders so the app starts on a fresh machine; never in production.
  if (
    nodeEnv === 'production' &&
    [accessSecret, refreshSecret].some((secret) =>
      secret.startsWith('replace-me'),
    )
  ) {
    throw new Error(
      'Placeholder JWT secrets from .env.example must be replaced in production',
    );
  }

  const aiMode = readString(raw, 'AI_MODE', 'mock');
  if (aiMode !== 'live' && aiMode !== 'mock') {
    throw new Error('AI_MODE must be "live" or "mock"');
  }

  const seedDemo = readBool(raw, 'SEED_DEMO_DATA', false);
  const seedPassword = readString(raw, 'SEED_PASSWORD', '');
  if (seedDemo) {
    if (nodeEnv === 'production') {
      throw new Error('SEED_DEMO_DATA must not be enabled in production');
    }
    if (seedPassword.length < 8) {
      throw new Error(
        'SEED_PASSWORD (min 8 chars) is required when SEED_DEMO_DATA=true',
      );
    }
  }

  return {
    NODE_ENV: nodeEnv as AppEnv['NODE_ENV'],
    PORT: readInt(raw, 'PORT', 3000, 1, 65535),
    DATABASE_URL: readDatabaseUrl(raw),
    DATABASE_POOL_MAX: readInt(raw, 'DATABASE_POOL_MAX', 10, 1, 100),
    DATABASE_SSL: readBool(raw, 'DATABASE_SSL', false),
    JWT_ACCESS_SECRET: accessSecret,
    JWT_REFRESH_SECRET: refreshSecret,
    JWT_ACCESS_TTL_SECONDS: readInt(
      raw,
      'JWT_ACCESS_TTL_SECONDS',
      900,
      60,
      86_400,
    ),
    JWT_REFRESH_TTL_SECONDS: readInt(
      raw,
      'JWT_REFRESH_TTL_SECONDS',
      604_800,
      3600,
      2_592_000,
    ),
    BCRYPT_ROUNDS: readInt(raw, 'BCRYPT_ROUNDS', 12, 4, 15),
    CORS_ORIGINS: readString(raw, 'CORS_ORIGINS', ''),
    THROTTLE_TTL_MS: readInt(raw, 'THROTTLE_TTL_MS', 60_000, 1000, 3_600_000),
    THROTTLE_LIMIT: readInt(raw, 'THROTTLE_LIMIT', 60, 1, 100_000),
    AUTH_THROTTLE_LIMIT: readInt(raw, 'AUTH_THROTTLE_LIMIT', 5, 1, 100_000),
    AI_THROTTLE_LIMIT: readInt(raw, 'AI_THROTTLE_LIMIT', 5, 1, 100_000),
    AI_MODE: aiMode,
    AI_API_KEY: readString(raw, 'AI_API_KEY', ''),
    AI_MODEL: readString(raw, 'AI_MODEL', 'claude-haiku-5-5'),
    AI_TIMEOUT_MS: readInt(raw, 'AI_TIMEOUT_MS', 8000, 500, 60_000),
    UPLOAD_DIR: readString(raw, 'UPLOAD_DIR', './uploads'),
    SWAGGER_ENABLED: readBool(raw, 'SWAGGER_ENABLED', nodeEnv !== 'production'),
    SEED_DEMO_DATA: seedDemo,
    SEED_PASSWORD: seedPassword,
  };
}

export function parseOrigins(csv: string | undefined): string[] {
  return (csv ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
}
