import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';

process.env.JWT_ACCESS_SECRET = 'test-access-secret-aaaaaaaaaaaaaaaa';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-bbbbbbbbbbbbbbbb';

describe('Day 61 - JWT authentication flow', () => {
  let app: INestApplication;
  const email = 'new.student@campus.edu';
  const password = 'Password123!';
  let access = '';
  let refresh = '';
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const { AppModule } = await import('../app.module.js');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
    );
    await app.init();
  });
  afterAll(() => app.close());

  it('1. register valid user -> 201, safe details only', async () => {
    const res = await http().post('/api/auth/register').send({ email, password }).expect(201);
    expect(res.body).toMatchObject({ email, roles: ['student'] });
    expect(res.body.passwordHash).toBeUndefined();
    expect(res.body.refreshHash).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain('argon2');
  });
  it('2. register same email again -> 409 (also with different letter case)', async () => {
    await http().post('/api/auth/register').send({ email, password }).expect(409);
    await http().post('/api/auth/register').send({ email: email.toUpperCase(), password }).expect(409);
  });
  it('3. invalid email / short / too long password -> 400', async () => {
    await http().post('/api/auth/register').send({ email: 'not-an-email', password }).expect(400);
    await http().post('/api/auth/register').send({ email: 'a@b.edu', password: 'short' }).expect(400);
    await http().post('/api/auth/register').send({ email: 'a@b.edu', password: 'x'.repeat(65) }).expect(400);
  });
  it('4. registering with a roles field -> 400, no privilege escalation', async () => {
    await http().post('/api/auth/register')
      .send({ email: 'sneaky@campus.edu', password, roles: ['admin'] }).expect(400);
  });

  it('5. login with correct credentials -> 200 + both tokens', async () => {
    const res = await http().post('/api/auth/login').send({ email, password }).expect(200);
    expect(res.body.accessToken).toBeTruthy();
    expect(res.body.refreshToken).toBeTruthy();
    access = res.body.accessToken;
    refresh = res.body.refreshToken;
  });
  it('6+7. wrong password and unknown email -> 401 with the SAME generic message', async () => {
    const wrong = await http().post('/api/auth/login').send({ email, password: 'WrongPass123!' }).expect(401);
    const unknown = await http().post('/api/auth/login').send({ email: 'nobody@campus.edu', password }).expect(401);
    expect(wrong.body.message).toBe('Invalid credentials');
    expect(unknown.body.message).toBe(wrong.body.message);
  });
  it('tokens: access has sub/email/roles (15m), refresh has only the user id (7d), no secrets inside', () => {
    const a = JSON.parse(Buffer.from(access.split('.')[1], 'base64url').toString());
    const r = JSON.parse(Buffer.from(refresh.split('.')[1], 'base64url').toString());
    expect(a).toMatchObject({ email, roles: ['student'] });
    expect(a.exp - a.iat).toBe(15 * 60);
    expect(r.exp - r.iat).toBe(7 * 24 * 3600);
    expect(r.email).toBeUndefined();
    expect(JSON.stringify([a, r]).toLowerCase()).not.toMatch(/password|hash/);
  });

  it('8. /auth/me without token -> 401', async () => {
    await http().get('/api/auth/me').expect(401);
  });
  it('9. /auth/me with valid token -> 200 and identifies the user', async () => {
    const res = await http().get('/api/auth/me').set('Authorization', `Bearer ${access}`).expect(200);
    expect(res.body).toMatchObject({ email, roles: ['student'] });
  });
  it('10. /auth/me with a tampered token -> 401', async () => {
    const tampered = access.slice(0, -2) + (access.endsWith('AA') ? 'BB' : 'AA');
    await http().get('/api/auth/me').set('Authorization', `Bearer ${tampered}`).expect(401);
  });
  it('/auth/me with an EXPIRED token and with a token signed by the wrong secret -> 401', async () => {
    const jwt = app.get(JwtService, { strict: false });
    const expired = await jwt.signAsync(
      { sub: 1, email, roles: ['student'] },
      { secret: process.env.JWT_ACCESS_SECRET, expiresIn: '-10s' },
    );
    const wrongSecret = await jwt.signAsync(
      { sub: 1, email, roles: ['student'] },
      { secret: 'some-other-secret', expiresIn: '15m' },
    );
    await http().get('/api/auth/me').set('Authorization', `Bearer ${expired}`).expect(401);
    await http().get('/api/auth/me').set('Authorization', `Bearer ${wrongSecret}`).expect(401);
  });
  it('a REFRESH token cannot be used as an access token -> 401', async () => {
    await http().get('/api/auth/me').set('Authorization', `Bearer ${refresh}`).expect(401);
  });

  it('11. refresh with the current refresh token -> 200, NEW pair', async () => {
    const res = await http().post('/api/auth/refresh').send({ refreshToken: refresh }).expect(200);
    expect(res.body.refreshToken).not.toBe(refresh);
    expect(res.body.accessToken).toBeTruthy();
    const old = refresh;
    refresh = res.body.refreshToken;
    access = res.body.accessToken;

    await http().post('/api/auth/refresh').send({ refreshToken: old }).expect(401);
  });
  it('refresh with invalid / garbage / access token -> 401', async () => {
    await http().post('/api/auth/refresh').send({ refreshToken: 'x'.repeat(30) }).expect(401);
    await http().post('/api/auth/refresh').send({ refreshToken: access }).expect(401);
  });
  it('14. logout without access token -> 401', async () => {
    await http().post('/api/auth/logout').expect(401);
  });
  it('13. logout, then refresh with the latest refresh token -> 401', async () => {
    await http().post('/api/auth/logout').set('Authorization', `Bearer ${access}`).expect(200);
    await http().post('/api/auth/refresh').send({ refreshToken: refresh }).expect(401);
  });
  it('logout limitation: the already-issued access token still works until it expires', async () => {
    await http().get('/api/auth/me').set('Authorization', `Bearer ${access}`).expect(200);
  });

  it('15. register/login/refresh are public; events GET public; POST /events needs a token', async () => {
    await http().post('/api/auth/login').send({ email, password }).expect(200);
    await http().get('/api/events').expect(200);
    await http().post('/api/events').send({}).expect(401);
  });
  it('POST /events with a valid token works (no API key needed any more)', async () => {
    const login = await http().post('/api/auth/login').send({ email, password }).expect(200);
    await http().post('/api/events').set('Authorization', `Bearer ${login.body.accessToken}`)
      .send({ title: 'Test', description: 'd', location: 'Main Hall', eventDate: '2027-01-20', category: 'technology' })
      .expect(201);
  });
});
