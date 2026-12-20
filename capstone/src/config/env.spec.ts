import { validateEnv } from './env.js';

const good = {
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/campus',
  JWT_ACCESS_SECRET: 'a'.repeat(40),
  JWT_REFRESH_SECRET: 'b'.repeat(40),
};

describe('validateEnv', () => {
  it('applies safe defaults', () => {
    const env = validateEnv(good);
    expect(env).toMatchObject({
      PORT: 3000,
      BCRYPT_ROUNDS: 12,
      AI_MODE: 'mock',
      JWT_ACCESS_TTL_SECONDS: 900,
    });
  });

  it('refuses to start without strong, different JWT secrets', () => {
    expect(() => validateEnv({})).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => validateEnv({ ...good, JWT_REFRESH_SECRET: 'short' })).toThrow(
      /JWT_REFRESH_SECRET/,
    );
    expect(() =>
      validateEnv({ ...good, JWT_REFRESH_SECRET: good.JWT_ACCESS_SECRET }),
    ).toThrow(/must differ/);
  });

  it('refuses to start without a PostgreSQL connection string', () => {
    const { DATABASE_URL: _omit, ...withoutDb } = good;
    expect(() => validateEnv(withoutDb)).toThrow(/DATABASE_URL/);
    expect(() =>
      validateEnv({ ...good, DATABASE_URL: 'mysql://x@localhost/db' }),
    ).toThrow(/DATABASE_URL/);
  });

  it('rejects out-of-range numbers and unknown modes', () => {
    expect(() => validateEnv({ ...good, PORT: '99999' })).toThrow(/PORT/);
    expect(() => validateEnv({ ...good, BCRYPT_ROUNDS: '2' })).toThrow(
      /BCRYPT_ROUNDS/,
    );
    expect(() => validateEnv({ ...good, AI_MODE: 'yolo' })).toThrow(/AI_MODE/);
  });

  it('refuses the .env.example placeholder secrets in production only', () => {
    const placeholders = {
      DATABASE_URL: good.DATABASE_URL,
      JWT_ACCESS_SECRET: 'replace-me-with-a-long-random-string-1',
      JWT_REFRESH_SECRET: 'replace-me-with-a-long-random-string-2',
    };
    expect(() => validateEnv(placeholders)).not.toThrow();
    expect(() =>
      validateEnv({ ...placeholders, NODE_ENV: 'production' }),
    ).toThrow(/Placeholder/);
  });

  it('never allows demo seed data in production', () => {
    expect(() =>
      validateEnv({
        ...good,
        NODE_ENV: 'production',
        SEED_DEMO_DATA: 'true',
        SEED_PASSWORD: 'Whatever123',
      }),
    ).toThrow(/production/);
  });
});
