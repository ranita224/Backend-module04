import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import pg from 'pg';
import request from 'supertest';

export const PASSWORD = 'TestPass123';
export const ACCOUNTS = {
  admin: 'admin@campus.edu',
  organizer: 'organizer@campus.edu',
  organizer2: 'organizer2@campus.edu',
  student: 'student@campus.edu',
} as const;

/**
 * Gives every test file a clean database: creates the tables if needed, then empties them.
 * Refuses to run unless the database name ends in "_test" (protects real data from a wrong URL).
 */
export async function resetDatabase(): Promise<void> {
  const url = process.env.DATABASE_URL ?? '';
  const dbName = new URL(url).pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(
      `Refusing to wipe database "${dbName}": test databases must be named *_test`,
    );
  }
  const { applySchema } = await import('../src/database/database.service.js');
  const pool = new pg.Pool({ connectionString: url });
  try {
    await applySchema(pool);
    await pool.query(
      'TRUNCATE registrations, events, users RESTART IDENTITY CASCADE',
    );
  } finally {
    await pool.end();
  }
}

export async function createApp(
  options: { reset?: boolean } = {},
): Promise<INestApplication> {
  if (options.reset !== false) await resetDatabase();
  // Imported lazily so a spec can change process.env before the app modules are evaluated.
  const { AppModule } = await import('../src/app.module.js');
  const { configureApp } = await import('../src/app.setup.js');
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  return app;
}

export async function login(
  app: INestApplication,
  email: string,
  password = PASSWORD,
) {
  const res = await request(app.getHttpServer())
    .post('/api/auth/login')
    .send({ email, password });
  return res;
}

export async function tokenFor(
  app: INestApplication,
  email: string,
): Promise<string> {
  const res = await login(app, email);
  return res.body.data.accessToken as string;
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export const inDays = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString();

export function validEvent(overrides: Record<string, unknown> = {}) {
  return {
    title: 'Robotics Open Day',
    description: 'See student robots in action and try building one yourself.',
    category: 'technology',
    location: 'Lab 3, Engineering Block',
    startsAt: inDays(10),
    capacity: 20,
    ...overrides,
  };
}

/** Creates an event as `token` and publishes it. Returns its id. */
export async function createPublishedEvent(
  app: INestApplication,
  token: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const created = await request(app.getHttpServer())
    .post('/api/events')
    .set(bearer(token))
    .send(validEvent(overrides));
  const id = created.body.data.id as string;
  await request(app.getHttpServer())
    .patch(`/api/events/${id}`)
    .set(bearer(token))
    .send({ status: 'published' });
  return id;
}

/** Registers a fresh student through the real API and returns its access token. */
export async function newStudent(
  app: INestApplication,
  n: number,
): Promise<string> {
  const email = `load${n}-${Date.now()}@campus.edu`;
  await request(app.getHttpServer())
    .post('/api/auth/register')
    .send({ email, password: PASSWORD, fullName: `Load User ${n}` });
  return tokenFor(app, email);
}
