import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Test-only values. Real secrets live in .env, which is git-ignored.
process.env.NODE_ENV = 'test';
// Tests run against their OWN PostgreSQL database and WIPE its tables before every app start.
// Never point this at your real data: helpers.ts refuses any database whose name does not end in "_test".
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://postgres:postgres@localhost:5432/campus_test';
process.env.JWT_ACCESS_SECRET =
  'test-access-secret-0123456789-abcdefghijklmnop';
process.env.JWT_REFRESH_SECRET =
  'test-refresh-secret-9876543210-ponmlkjihgfedcba';
process.env.BCRYPT_ROUNDS = '4'; // fast hashing in tests only
process.env.THROTTLE_LIMIT = '100000';
process.env.AUTH_THROTTLE_LIMIT = '100000';
process.env.AI_THROTTLE_LIMIT = '100000';
process.env.SEED_DEMO_DATA = 'true';
process.env.SEED_PASSWORD = 'TestPass123';
process.env.AI_MODE = 'mock';
process.env.SWAGGER_ENABLED = 'false';
process.env.CORS_ORIGINS = 'http://allowed.example';
process.env.UPLOAD_DIR = join(tmpdir(), `campus-hub-test-${process.pid}`);
