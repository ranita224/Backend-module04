import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';

describe('Rate limiting (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    // Set BEFORE the app modules are evaluated: the auth limit is read at import time.
    process.env.AUTH_THROTTLE_LIMIT = '3';
    process.env.THROTTLE_LIMIT = '8';
    process.env.AI_THROTTLE_LIMIT = '2';
    const { createApp } = await import('./helpers.js');
    app = await createApp();
  });
  afterAll(() => app.close());

  it('returns 429 in the standard error format after too many login attempts', async () => {
    const attempt = () =>
      request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: 'student@campus.edu', password: 'WrongPass999' });

    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await attempt()).status);

    expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
    expect(statuses.slice(3)).toEqual([429, 429]);

    const blocked = await attempt();
    expect(blocked.body).toMatchObject({
      success: false,
      error: { statusCode: 429, code: 'TOO_MANY_REQUESTS' },
    });
  });

  it('gives the AI endpoint its own, tighter limit', async () => {
    // Sign a token directly: logging in would itself be rate limited in this spec.
    const { bearer } = await import('./helpers.js');
    const { SEED_ORGANIZER_ID } = await import('../src/users/seed-users.js');
    const token = await app
      .get(JwtService)
      .signAsync(
        { sub: SEED_ORGANIZER_ID },
        { secret: process.env.JWT_ACCESS_SECRET, expiresIn: 60 },
      );
    const call = () =>
      request(app.getHttpServer())
        .post('/api/ai/event-description')
        .set(bearer(token))
        .send({ title: 'Intro to ML', category: 'technology' });

    expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(429);
  });
});
