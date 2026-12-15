import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import {
  ACCOUNTS,
  PASSWORD,
  bearer,
  createApp,
  login,
  tokenFor,
} from './helpers.js';

describe('Auth (e2e)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createApp();
  });
  afterAll(() => app.close());

  describe('register', () => {
    it('creates a student and never returns password data', async () => {
      const res = await http().post('/api/auth/register').send({
        email: 'New.Person@Campus.edu ',
        password: 'Abcdef123',
        fullName: ' New Person ',
      });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toMatchObject({
        email: 'new.person@campus.edu', // trimmed + lowercased
        fullName: 'New Person',
        role: 'student',
      });
      expect(JSON.stringify(res.body)).not.toMatch(/password|hash/i);
    });

    it('rejects a duplicate email with 409', async () => {
      const res = await http().post('/api/auth/register').send({
        email: ACCOUNTS.student,
        password: 'Abcdef123',
        fullName: 'Copy Cat',
      });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CONFLICT');
    });

    it('rejects weak, missing or oversized passwords with 400', async () => {
      const base = { email: 'weak@campus.edu', fullName: 'Weak Pass' };
      for (const password of [
        'short1',
        'onlyletters',
        '12345678',
        'a1'.repeat(40),
      ]) {
        const res = await http()
          .post('/api/auth/register')
          .send({ ...base, password });
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
      }
    });

    it('blocks privilege escalation: "role" in the body is rejected', async () => {
      const res = await http().post('/api/auth/register').send({
        email: 'sneaky@campus.edu',
        password: 'Abcdef123',
        fullName: 'Sneaky One',
        role: 'admin',
      });
      expect(res.status).toBe(400);
      expect(res.body.error.details).toContain(
        'property role should not exist',
      );
    });
  });

  describe('login', () => {
    it('returns tokens and the expiry for valid credentials', async () => {
      const res = await login(app, ACCOUNTS.student);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        tokenType: 'Bearer',
        expiresIn: 900,
      });
      expect(res.body.data.accessToken).toBeTypeOf('string');
      expect(res.body.data.refreshToken).toBeTypeOf('string');
    });

    it('gives the same 401 for a wrong password and an unknown email', async () => {
      const wrongPassword = await login(app, ACCOUNTS.student, 'WrongPass999');
      const unknownEmail = await login(app, 'ghost@campus.edu', 'WrongPass999');
      expect(wrongPassword.status).toBe(401);
      expect(unknownEmail.status).toBe(401);
      expect(wrongPassword.body.error.message).toBe(
        unknownEmail.body.error.message,
      );
    });
  });

  describe('protected routes', () => {
    it('returns 401 without a token', async () => {
      const res = await http().get('/api/events');
      expect(res.status).toBe(401);
      expect(res.body).toMatchObject({
        success: false,
        error: { statusCode: 401 },
      });
    });

    it('returns 401 for a garbage token', async () => {
      const res = await http().get('/api/events').set(bearer('not.a.jwt'));
      expect(res.status).toBe(401);
    });

    it('returns 401 for an expired token', async () => {
      const jwt = app.get(JwtService);
      const me = (
        await http()
          .get('/api/users/me')
          .set(bearer(await tokenFor(app, ACCOUNTS.student)))
      ).body.data;
      const expired = await jwt.signAsync(
        { sub: me.id },
        {
          secret: process.env.JWT_ACCESS_SECRET,
          expiresIn: -10,
          algorithm: 'HS256',
        },
      );
      const res = await http().get('/api/users/me').set(bearer(expired));
      expect(res.status).toBe(401);
    });

    it('returns 401 for a token signed with the wrong secret', async () => {
      const jwt = app.get(JwtService);
      const forged = await jwt.signAsync(
        { sub: 'x' },
        { secret: 'some-other-secret-that-is-long-enough-123', expiresIn: 60 },
      );
      const res = await http().get('/api/users/me').set(bearer(forged));
      expect(res.status).toBe(401);
    });

    it('does not accept a refresh token as an access token', async () => {
      const refreshToken = (await login(app, ACCOUNTS.student)).body.data
        .refreshToken;
      const res = await http().get('/api/users/me').set(bearer(refreshToken));
      expect(res.status).toBe(401);
    });

    it('/health stays public', async () => {
      expect((await http().get('/api/health')).status).toBe(200);
    });
  });

  describe('refresh + logout', () => {
    it('rotates refresh tokens and revokes the session when an old one is reused', async () => {
      const first = (await login(app, ACCOUNTS.organizer2)).body.data;

      const rotated = await http()
        .post('/api/auth/refresh')
        .send({ refreshToken: first.refreshToken });
      expect(rotated.status).toBe(200);
      expect(rotated.body.data.refreshToken).not.toBe(first.refreshToken);

      // reusing the OLD token => 401 and the whole session is revoked
      const reuse = await http()
        .post('/api/auth/refresh')
        .send({ refreshToken: first.refreshToken });
      expect(reuse.status).toBe(401);
      const afterRevoke = await http()
        .post('/api/auth/refresh')
        .send({ refreshToken: rotated.body.data.refreshToken });
      expect(afterRevoke.status).toBe(401);
    });

    it('logout invalidates the refresh token', async () => {
      const tokens = (await login(app, ACCOUNTS.organizer2)).body.data;
      const out = await http()
        .post('/api/auth/logout')
        .set(bearer(tokens.accessToken));
      expect(out.status).toBe(200);
      const res = await http()
        .post('/api/auth/refresh')
        .send({ refreshToken: tokens.refreshToken });
      expect(res.status).toBe(401);
    });
  });

  describe('roles', () => {
    it('lets only an admin list users and change roles', async () => {
      const student = await tokenFor(app, ACCOUNTS.student);
      const admin = await tokenFor(app, ACCOUNTS.admin);

      expect((await http().get('/api/users').set(bearer(student))).status).toBe(
        403,
      );
      const list = await http().get('/api/users').set(bearer(admin));
      expect(list.status).toBe(200);
      expect(JSON.stringify(list.body)).not.toMatch(
        /passwordHash|refreshTokenHash/,
      );

      const me = (await http().get('/api/users/me').set(bearer(student))).body
        .data;
      const promote = await http()
        .patch(`/api/users/${me.id}/role`)
        .set(bearer(student))
        .send({ role: 'admin' });
      expect(promote.status).toBe(403);
    });

    it('applies a role change immediately (role is read from the store, not the token)', async () => {
      const admin = await tokenFor(app, ACCOUNTS.admin);
      await http().post('/api/auth/register').send({
        email: 'promoted@campus.edu',
        password: PASSWORD,
        fullName: 'Promoted User',
      });
      const token = await tokenFor(app, 'promoted@campus.edu');
      const me = (await http().get('/api/users/me').set(bearer(token))).body
        .data;

      expect((await http().get('/api/users').set(bearer(token))).status).toBe(
        403,
      );
      await http()
        .patch(`/api/users/${me.id}/role`)
        .set(bearer(admin))
        .send({ role: 'admin' })
        .expect(200);
      expect((await http().get('/api/users').set(bearer(token))).status).toBe(
        200,
      ); // same token, new power
    });

    it('stops an admin from changing their own role', async () => {
      const admin = await tokenFor(app, ACCOUNTS.admin);
      const me = (await http().get('/api/users/me').set(bearer(admin))).body
        .data;
      const res = await http()
        .patch(`/api/users/${me.id}/role`)
        .set(bearer(admin))
        .send({ role: 'student' });
      expect(res.status).toBe(409);
    });

    it('rejects a malformed id with 400 (ParseUUIDPipe)', async () => {
      const admin = await tokenFor(app, ACCOUNTS.admin);
      const res = await http()
        .patch('/api/users/not-a-uuid/role')
        .set(bearer(admin))
        .send({ role: 'student' });
      expect(res.status).toBe(400);
    });
  });
});
