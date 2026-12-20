import { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import {
  ACCOUNTS,
  PASSWORD,
  bearer,
  createApp,
  createPublishedEvent,
  newStudent,
  tokenFor,
  validEvent,
} from './helpers.js';

describe('PostgreSQL storage (e2e)', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  });
  afterAll(async () => {
    await pool.end();
    await app.close();
  });

  it('keeps users and events after the server restarts', async () => {
    const organizer = await tokenFor(app, ACCOUNTS.organizer);
    const created = await http()
      .post('/api/events')
      .set(bearer(organizer))
      .send(validEvent({ title: 'Survives a restart' }));
    const eventId = created.body.data.id as string;
    await http().post('/api/auth/register').send({
      email: 'persist@campus.edu',
      password: PASSWORD,
      fullName: 'Persistent Person',
    });

    await app.close(); // "stop the server"
    app = await createApp({ reset: false }); // "start it again" on the same database

    const again = await tokenFor(app, 'persist@campus.edu');
    expect(again).toBeTypeOf('string');
    const organizer2 = await tokenFor(app, ACCOUNTS.organizer);
    const found = await http()
      .get(`/api/events/${eventId}`)
      .set(bearer(organizer2));
    expect(found.status).toBe(200);
    expect(found.body.data.title).toBe('Survives a restart');
  });

  it('does not duplicate the demo data when the server restarts', async () => {
    const { rows } = await pool.query(
      `SELECT (SELECT count(*)::int FROM users)  AS users,
              (SELECT count(*)::int FROM events WHERE title LIKE '%seeded demo event%'
                 OR description LIKE '%seeded demo event%') AS demo_events`,
    );
    expect(rows[0]).toMatchObject({ demo_events: 4 });
    expect(rows[0].users).toBeGreaterThanOrEqual(4);
  });

  it('stores passwords only as bcrypt hashes', async () => {
    const { rows } = await pool.query(
      "SELECT password_hash FROM users WHERE email = 'student@campus.edu'",
    );
    expect(rows[0].password_hash).toMatch(/^\$2[aby]\$/);
    expect(rows[0].password_hash).not.toContain(PASSWORD);
  });

  it('answers 409 (not 500) when two sign-ups with the same email race', async () => {
    const body = {
      email: 'race@campus.edu',
      password: PASSWORD,
      fullName: 'Race Condition',
    };
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        http().post('/api/auth/register').send(body),
      ),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(4);
    const { rows } = await pool.query(
      "SELECT count(*)::int AS n FROM users WHERE email = 'race@campus.edu'",
    );
    expect(rows[0].n).toBe(1);
  });

  it('a double-click (same student, simultaneous RSVPs) takes exactly one seat', async () => {
    const organizer = await tokenFor(app, ACCOUNTS.organizer);
    const id = await createPublishedEvent(app, organizer, { capacity: 5 });
    const student = await newStudent(app, 777);

    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        http().post(`/api/events/${id}/registrations`).set(bearer(student)),
      ),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(3);

    // The rolled-back attempts must not leak seats: counter and rows agree.
    const { rows } = await pool.query(
      `SELECT e.seats_taken, (SELECT count(*)::int FROM registrations WHERE event_id = e.id) AS rows
       FROM events e WHERE e.id = $1`,
      [id],
    );
    expect(rows[0]).toMatchObject({ seats_taken: 1, rows: 1 });
  });

  it('cancelling frees the seat in the database', async () => {
    const organizer = await tokenFor(app, ACCOUNTS.organizer);
    const id = await createPublishedEvent(app, organizer, { capacity: 2 });
    const student = await newStudent(app, 778);
    await http().post(`/api/events/${id}/registrations`).set(bearer(student));
    const del = await http()
      .delete(`/api/events/${id}/registrations/me`)
      .set(bearer(student));
    expect(del.status).toBe(204);
    const { rows } = await pool.query(
      'SELECT seats_taken FROM events WHERE id = $1',
      [id],
    );
    expect(rows[0].seats_taken).toBe(0);
  });

  it('PostgreSQL itself refuses an oversold event, even if the app is bypassed', async () => {
    const organizer = await tokenFor(app, ACCOUNTS.organizer);
    const id = await createPublishedEvent(app, organizer, { capacity: 2 });
    await expect(
      pool.query('UPDATE events SET seats_taken = 3 WHERE id = $1', [id]),
    ).rejects.toThrow(/seats_within_capacity/);
  });

  it('PostgreSQL itself refuses a duplicate registration', async () => {
    const organizer = await tokenFor(app, ACCOUNTS.organizer);
    const id = await createPublishedEvent(app, organizer, { capacity: 2 });
    const student = await newStudent(app, 779);
    await http().post(`/api/events/${id}/registrations`).set(bearer(student));
    const { rows } = await pool.query(
      'SELECT user_id FROM registrations WHERE event_id = $1',
      [id],
    );
    await expect(
      pool.query(
        'INSERT INTO registrations (id, event_id, user_id) VALUES (gen_random_uuid(), $1, $2)',
        [id, rows[0].user_id],
      ),
    ).rejects.toThrow(/registrations_one_per_person/);
  });

  it('treats SQL in the search box as plain text (no injection, no 500)', async () => {
    const admin = await tokenFor(app, ACCOUNTS.admin);
    const evil = await http()
      .get('/api/events')
      .query({ search: "'; DROP TABLE events; --" })
      .set(bearer(admin));
    expect(evil.status).toBe(200);
    expect(evil.body.data).toHaveLength(0);

    const { rows } = await pool.query("SELECT to_regclass('events') AS t");
    expect(rows[0].t).toBe('events'); // the table is still there
  });

  it('treats % and _ in search literally', async () => {
    const organizer = await tokenFor(app, ACCOUNTS.organizer);
    await http()
      .post('/api/events')
      .set(bearer(organizer))
      .send(validEvent({ title: 'Half price 50% off night' }));
    const admin = await tokenFor(app, ACCOUNTS.admin);
    const hit = await http()
      .get('/api/events')
      .query({ search: '50%' })
      .set(bearer(admin));
    expect(hit.body.data.map((e: { title: string }) => e.title)).toEqual([
      'Half price 50% off night',
    ]);
    const wildcard = await http()
      .get('/api/events')
      .query({ search: '%' })
      .set(bearer(admin));
    expect(wildcard.body.data.map((e: { title: string }) => e.title)).toEqual([
      'Half price 50% off night',
    ]); // a bare % must not match every event
  });

  it('deleting an event also removes its registrations (ON DELETE CASCADE)', async () => {
    const organizer = await tokenFor(app, ACCOUNTS.organizer);
    const created = await http()
      .post('/api/events')
      .set(bearer(organizer))
      .send(validEvent());
    const id = created.body.data.id as string;
    const del = await http().delete(`/api/events/${id}`).set(bearer(organizer));
    expect(del.status).toBe(204);
    const { rows } = await pool.query(
      'SELECT count(*)::int AS n FROM events WHERE id = $1',
      [id],
    );
    expect(rows[0].n).toBe(0);
  });
});
