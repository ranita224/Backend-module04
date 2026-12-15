import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import {
  ACCOUNTS,
  bearer,
  createApp,
  createPublishedEvent,
  inDays,
  newStudent,
  tokenFor,
  validEvent,
} from './helpers.js';

describe('Events, RBAC and registrations (e2e)', () => {
  let app: INestApplication;
  let organizer: string;
  let organizer2: string;
  let student: string;
  let admin: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
    [organizer, organizer2, student, admin] = await Promise.all([
      tokenFor(app, ACCOUNTS.organizer),
      tokenFor(app, ACCOUNTS.organizer2),
      tokenFor(app, ACCOUNTS.student),
      tokenFor(app, ACCOUNTS.admin),
    ]);
  });
  afterAll(() => app.close());

  describe('create / validation', () => {
    it('lets an organizer create a draft owned by them', async () => {
      const res = await http()
        .post('/api/events')
        .set(bearer(organizer))
        .send(validEvent());
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        status: 'draft',
        seatsTaken: 0,
        seatsLeft: 20,
      });
      expect(res.body.data.organizerId).toBeTypeOf('string');
    });

    it('forbids students from creating events (403)', async () => {
      const res = await http()
        .post('/api/events')
        .set(bearer(student))
        .send(validEvent());
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });

    it('returns every validation problem in the standard format', async () => {
      const res = await http().post('/api/events').set(bearer(organizer)).send({
        title: 'x',
        category: 'nope',
        capacity: -5,
        startsAt: 'yesterday',
        organizerId: 'hacker',
      });
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        success: false,
        error: {
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          path: '/api/events',
        },
      });
      expect(res.body.error.details.length).toBeGreaterThanOrEqual(4);
      expect(res.body.error.requestId).toBeTypeOf('string');
      expect(JSON.stringify(res.body)).not.toMatch(/at .*\.(ts|js):\d+/); // no stack trace
    });

    it('rejects a start date in the past', async () => {
      const res = await http()
        .post('/api/events')
        .set(bearer(organizer))
        .send(validEvent({ startsAt: '2020-01-01T10:00:00Z' }));
      expect(res.status).toBe(400);
      expect(res.body.error.message).toMatch(/future/);
    });

    it('rejects malformed JSON without leaking parser details', async () => {
      const res = await http()
        .post('/api/events')
        .set(bearer(organizer))
        .set('Content-Type', 'application/json')
        .send('{"title": ');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('MALFORMED_BODY');
    });
  });

  describe('visibility and ownership', () => {
    it('hides drafts from students (404) but shows them to the owner and admin', async () => {
      const draft = (
        await http()
          .post('/api/events')
          .set(bearer(organizer))
          .send(validEvent({ title: 'Secret Draft' }))
      ).body.data;

      expect(
        (await http().get(`/api/events/${draft.id}`).set(bearer(student)))
          .status,
      ).toBe(404);
      expect(
        (await http().get(`/api/events/${draft.id}`).set(bearer(organizer2)))
          .status,
      ).toBe(404);
      expect(
        (await http().get(`/api/events/${draft.id}`).set(bearer(organizer)))
          .status,
      ).toBe(200);
      expect(
        (await http().get(`/api/events/${draft.id}`).set(bearer(admin))).status,
      ).toBe(200);

      const studentList = await http()
        .get('/api/events?search=Secret')
        .set(bearer(student));
      expect(studentList.body.data).toHaveLength(0);
      expect(studentList.body.meta.total).toBe(0);
    });

    it('lets an organizer edit only their own events (403 for others, 200 for admin)', async () => {
      const id = await createPublishedEvent(app, organizer);

      const other = await http()
        .patch(`/api/events/${id}`)
        .set(bearer(organizer2))
        .send({ title: 'Hijacked' });
      expect(other.status).toBe(403);
      const byStudent = await http()
        .patch(`/api/events/${id}`)
        .set(bearer(student))
        .send({ title: 'Hijacked' });
      expect(byStudent.status).toBe(403);

      const owner = await http()
        .patch(`/api/events/${id}`)
        .set(bearer(organizer))
        .send({ title: 'Renamed By Owner' });
      expect(owner.status).toBe(200);
      expect(owner.body.data.title).toBe('Renamed By Owner');
      const byAdmin = await http()
        .patch(`/api/events/${id}`)
        .set(bearer(admin))
        .send({ location: 'Admin Wing' });
      expect(byAdmin.status).toBe(200);
    });

    it('does not let the owner be changed through PATCH', async () => {
      const id = await createPublishedEvent(app, organizer);
      const res = await http()
        .patch(`/api/events/${id}`)
        .set(bearer(organizer))
        .send({ organizerId: 'someone-else' });
      expect(res.status).toBe(400);
    });

    it('enforces status transitions (cancelled is final)', async () => {
      const id = await createPublishedEvent(app, organizer);
      expect(
        (
          await http()
            .patch(`/api/events/${id}`)
            .set(bearer(organizer))
            .send({ status: 'draft' })
        ).status,
      ).toBe(409);
      expect(
        (
          await http()
            .patch(`/api/events/${id}`)
            .set(bearer(organizer))
            .send({ status: 'cancelled' })
        ).status,
      ).toBe(200);
      expect(
        (
          await http()
            .patch(`/api/events/${id}`)
            .set(bearer(organizer))
            .send({ title: 'Too late' })
        ).status,
      ).toBe(409);
    });

    it('deletes with 204 and then returns 404', async () => {
      const id = await createPublishedEvent(app, organizer);
      expect(
        (await http().delete(`/api/events/${id}`).set(bearer(organizer2)))
          .status,
      ).toBe(403);
      expect(
        (await http().delete(`/api/events/${id}`).set(bearer(organizer)))
          .status,
      ).toBe(204);
      expect(
        (await http().get(`/api/events/${id}`).set(bearer(organizer))).status,
      ).toBe(404);
    });
  });

  describe('listing', () => {
    it('filters, sorts and paginates with correct totals', async () => {
      const tag = `Listing${Date.now()}`;
      for (const [i, category] of ['arts', 'arts', 'sports'].entries()) {
        await createPublishedEvent(app, organizer, {
          title: `${tag} ${i}`,
          category,
          startsAt: inDays(20 + i),
        });
      }

      const res = await http()
        .get(
          `/api/events?search=${tag}&category=arts&sortBy=startsAt&order=desc&limit=1&page=2`,
        )
        .set(bearer(student));
      expect(res.status).toBe(200);
      expect(res.body.meta).toEqual({
        total: 2,
        page: 2,
        limit: 1,
        totalPages: 2,
      });
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].title).toBe(`${tag} 0`); // desc order => page 2 holds the earlier one
    });

    it('rejects bad query values with 400', async () => {
      for (const q of [
        'limit=500',
        'page=0',
        'sortBy=password',
        'order=sideways',
        'category=cooking',
        'page=abc',
      ]) {
        const res = await http().get(`/api/events?${q}`).set(bearer(student));
        expect(res.status, q).toBe(400);
      }
    });
  });

  describe('registrations', () => {
    it('registers, blocks duplicates, shows my registrations and cancels', async () => {
      const id = await createPublishedEvent(app, organizer, { capacity: 5 });

      const first = await http()
        .post(`/api/events/${id}/registrations`)
        .set(bearer(student));
      expect(first.status).toBe(201);
      const dup = await http()
        .post(`/api/events/${id}/registrations`)
        .set(bearer(student));
      expect(dup.status).toBe(409);

      const event = (await http().get(`/api/events/${id}`).set(bearer(student)))
        .body.data;
      expect(event).toMatchObject({ seatsTaken: 1, seatsLeft: 4 });

      const mine = await http()
        .get('/api/registrations/me')
        .set(bearer(student));
      expect(
        mine.body.data.some((r: { eventId: string }) => r.eventId === id),
      ).toBe(true);

      expect(
        (
          await http()
            .delete(`/api/events/${id}/registrations/me`)
            .set(bearer(student))
        ).status,
      ).toBe(204);
      expect(
        (
          await http()
            .delete(`/api/events/${id}/registrations/me`)
            .set(bearer(student))
        ).status,
      ).toBe(404);
      expect(
        (await http().get(`/api/events/${id}`).set(bearer(student))).body.data
          .seatsLeft,
      ).toBe(5);
    });

    it('cannot register for drafts, cancelled events or unknown events', async () => {
      const draft = (
        await http()
          .post('/api/events')
          .set(bearer(organizer))
          .send(validEvent())
      ).body.data.id;
      expect(
        (
          await http()
            .post(`/api/events/${draft}/registrations`)
            .set(bearer(student))
        ).status,
      ).toBe(404);

      const cancelled = await createPublishedEvent(app, organizer);
      await http()
        .patch(`/api/events/${cancelled}`)
        .set(bearer(organizer))
        .send({ status: 'cancelled' });
      expect(
        (
          await http()
            .post(`/api/events/${cancelled}/registrations`)
            .set(bearer(student))
        ).status,
      ).toBe(409);

      expect(
        (
          await http()
            .post(
              '/api/events/11111111-1111-4111-8111-000000000000/registrations',
            )
            .set(bearer(student))
        ).status,
      ).toBe(404);
    });

    it('NEVER oversells: 12 simultaneous requests for 3 seats => exactly 3 succeed', async () => {
      const id = await createPublishedEvent(app, organizer, { capacity: 3 });
      const tokens = await Promise.all(
        Array.from({ length: 12 }, (_, i) => newStudent(app, i)),
      );

      const results = await Promise.all(
        tokens.map((t) =>
          http().post(`/api/events/${id}/registrations`).set(bearer(t)),
        ),
      );
      const statuses = results.map((r) => r.status);
      expect(statuses.filter((s) => s === 201)).toHaveLength(3);
      expect(statuses.filter((s) => s === 409)).toHaveLength(9);

      const event = (
        await http().get(`/api/events/${id}`).set(bearer(organizer))
      ).body.data;
      expect(event).toMatchObject({ seatsTaken: 3, seatsLeft: 0 });
    });

    it('shows attendee personal data only to the owner or admin', async () => {
      const id = await createPublishedEvent(app, organizer);
      await http().post(`/api/events/${id}/registrations`).set(bearer(student));

      expect(
        (
          await http()
            .get(`/api/events/${id}/registrations`)
            .set(bearer(student))
        ).status,
      ).toBe(403);
      expect(
        (
          await http()
            .get(`/api/events/${id}/registrations`)
            .set(bearer(organizer2))
        ).status,
      ).toBe(403);
      const ok = await http()
        .get(`/api/events/${id}/registrations`)
        .set(bearer(organizer));
      expect(ok.status).toBe(200);
      expect(ok.body.data[0]).toMatchObject({ email: ACCOUNTS.student });
      expect(ok.body.meta.total).toBe(1);
    });

    it('refuses to shrink capacity below the seats already taken, and to delete a booked event', async () => {
      const id = await createPublishedEvent(app, organizer, { capacity: 5 });
      await http().post(`/api/events/${id}/registrations`).set(bearer(student));
      expect(
        (
          await http()
            .patch(`/api/events/${id}`)
            .set(bearer(organizer))
            .send({ capacity: 0 })
        ).status,
      ).toBe(400);
      await http()
        .post(`/api/events/${id}/registrations`)
        .set(bearer(await tokenFor(app, ACCOUNTS.organizer2)));
      const tooLow = await http()
        .patch(`/api/events/${id}`)
        .set(bearer(organizer))
        .send({ capacity: 1 });
      expect(tooLow.status).toBe(409);
      const exact = await http()
        .patch(`/api/events/${id}`)
        .set(bearer(organizer))
        .send({ capacity: 2 });
      expect(exact.status).toBe(200);
      expect(
        (await http().delete(`/api/events/${id}`).set(bearer(organizer)))
          .status,
      ).toBe(409);
    });
  });

  describe('security headers and CORS', () => {
    it('sends helmet headers and hides x-powered-by', async () => {
      const res = await http().get('/api/health');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['strict-transport-security']).toBeDefined();
      expect(res.headers['x-powered-by']).toBeUndefined();
      expect(res.headers['x-request-id']).toBeDefined();
    });

    it('allows only listed origins', async () => {
      const allowed = await http()
        .get('/api/health')
        .set('Origin', 'http://allowed.example');
      expect(allowed.headers['access-control-allow-origin']).toBe(
        'http://allowed.example',
      );
      const denied = await http()
        .get('/api/health')
        .set('Origin', 'http://evil.example');
      expect(denied.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('ignores an unsafe client-supplied request id', async () => {
      const res = await http()
        .get('/api/health')
        .set('X-Request-Id', 'bad id; drop table');
      expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    });
  });
});
