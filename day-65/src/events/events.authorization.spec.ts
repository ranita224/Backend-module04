import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../app.module.js';

process.env.JWT_ACCESS_SECRET ??= 'test-access-secret';
process.env.JWT_REFRESH_SECRET ??= 'test-refresh-secret';

const PASSWORD = 'Password123!';

describe('Day 62 - event & session authorization', () => {
  let app: INestApplication;
  const token: Record<string, string> = {};

  const login = async (email: string) => {
    const res = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email, password: PASSWORD })
      .expect(201);
    return res.body.accessToken as string;
  };
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
    );
    await app.init();

    token.admin = await login('admin@campus.edu');
    token.org10 = await login('organizer1@campus.edu');
    token.org20 = await login('organizer2@campus.edu');
    token.student = await login('student@campus.edu');
  });
  afterAll(() => app.close());

  it('1. ADMIN updates evt-102 -> 200', async () => {
    const res = await http().patch('/api/events/evt-102')
      .set('Authorization', `Bearer ${token.admin}`).send({ title: 'Hackathon (admin edit)' }).expect(200);
    expect(res.body.title).toBe('Hackathon (admin edit)');
  });
  it('2. Organizer user-10 updates own evt-101 -> 200', async () => {
    await http().patch('/api/events/evt-101')
      .set('Authorization', `Bearer ${token.org10}`).send({ location: 'Lab 9' }).expect(200);
  });
  it('3. Organizer user-10 updates evt-102 (owned by user-20) -> 404', async () => {
    await http().patch('/api/events/evt-102')
      .set('Authorization', `Bearer ${token.org10}`).send({ title: 'hijack' }).expect(404);
  });
  it('4. STUDENT updates evt-101 -> 403', async () => {
    await http().patch('/api/events/evt-101')
      .set('Authorization', `Bearer ${token.student}`).send({ title: 'x' }).expect(403);
  });

  it('5. Organizer updates a session under own evt-101 -> 200', async () => {
    await http().patch('/api/events/evt-101/sessions/ses-201')
      .set('Authorization', `Bearer ${token.org10}`).send({ room: 'Room 7' }).expect(200);
  });
  it('6. Organizer user-10 updates a session under evt-102 -> 404', async () => {
    await http().patch('/api/events/evt-102/sessions/ses-204')
      .set('Authorization', `Bearer ${token.org10}`).send({ room: 'Room 7' }).expect(404);
  });
  it('7. STUDENT updates a session -> 403', async () => {
    await http().patch('/api/events/evt-101/sessions/ses-201')
      .set('Authorization', `Bearer ${token.student}`).send({ room: 'Room 7' }).expect(403);
  });
  it('8. Event ID that does not exist -> 404 (admin, organizer and student)', async () => {
    for (const t of [token.admin, token.org10, token.student]) {
      await http().patch('/api/events/evt-999').set('Authorization', `Bearer ${t}`).send({ title: 'x' }).expect(404);
    }
    await http().patch('/api/events/evt-999/sessions/ses-201')
      .set('Authorization', `Bearer ${token.admin}`).send({ room: 'x' }).expect(404);
  });
  it('8b. Missing session under an existing event -> 404', async () => {
    await http().patch('/api/events/evt-101/sessions/ses-999')
      .set('Authorization', `Bearer ${token.admin}`).send({ room: 'x' }).expect(404);
  });
  it('9. Session that belongs to a different event than the URL -> 404', async () => {
    await http().patch('/api/events/evt-101/sessions/ses-204')
      .set('Authorization', `Bearer ${token.org10}`).send({ room: 'x' }).expect(404);
    await http().patch('/api/events/evt-101/sessions/ses-204')
      .set('Authorization', `Bearer ${token.admin}`).send({ room: 'x' }).expect(404);
  });

  it('ADMIN can update a session under any event -> 200', async () => {
    await http().patch('/api/events/evt-102/sessions/ses-204')
      .set('Authorization', `Bearer ${token.admin}`).send({ room: 'Hall B' }).expect(200);
  });
  it('No token -> 401', async () => {
    await http().patch('/api/events/evt-101').send({ title: 'x' }).expect(401);
  });
  it('organizerId in the body is rejected (400), ownership cannot be spoofed', async () => {
    await http().patch('/api/events/evt-101')
      .set('Authorization', `Bearer ${token.org10}`).send({ organizerId: 'user-10' }).expect(400);

    await http().patch('/api/events/evt-102')
      .set('Authorization', `Bearer ${token.org10}`).send({ organizerId: 'user-10' }).expect(404);
  });
  it('404 for "not yours" looks identical to 404 for "does not exist"', async () => {
    const notYours = await http().patch('/api/events/evt-102')
      .set('Authorization', `Bearer ${token.org10}`).send({ title: 'x' });
    const missing = await http().patch('/api/events/evt-999')
      .set('Authorization', `Bearer ${token.org10}`).send({ title: 'x' });
    expect(notYours.status).toBe(404);
    expect(notYours.body.message.replace('evt-102', 'ID')).toBe(missing.body.message.replace('evt-999', 'ID'));
  });
  it('session end before start -> 400 (service rule)', async () => {
    await http().patch('/api/events/evt-101/sessions/ses-201')
      .set('Authorization', `Bearer ${token.org10}`)
      .send({ endsAt: '2020-01-01T00:00:00.000Z' }).expect(400);
  });
  it('create: organizer -> 201 and organizerId is taken from the token; student -> 403', async () => {
    const res = await http().post('/api/events').set('Authorization', `Bearer ${token.org20}`)
      .send({ title: 'New', description: 'd', location: 'l', eventDate: '2027-03-01T10:00:00.000Z', category: 'tech' }).expect(201);
    expect(res.body.organizerId).toBe('user-20');
    await http().post('/api/events').set('Authorization', `Bearer ${token.student}`)
      .send({ title: 'New', description: 'd', location: 'l', eventDate: '2027-03-01T10:00:00.000Z', category: 'tech' }).expect(403);
  });
  it('delete: non-owner organizer -> 404, owner -> 200, student -> 403', async () => {
    await http().delete('/api/events/evt-104').set('Authorization', `Bearer ${token.org10}`).expect(404);
    await http().delete('/api/events/evt-104').set('Authorization', `Bearer ${token.student}`).expect(403);
    await http().delete('/api/events/evt-104').set('Authorization', `Bearer ${token.org20}`).expect(200);
  });

  describe('viewing (canView) - evt-108 is an unpublished draft owned by user-10', () => {
    const get = (url: string, t?: string) => {
      const r = http().get(url);
      return t ? r.set('Authorization', `Bearer ${t}`) : r;
    };

    it('GET without a token -> 401', async () => {
      await get('/api/events/evt-101').expect(401);
      await get('/api/events').expect(401);
    });
    it('everyone signed in can read a published event and its sessions', async () => {
      for (const t of [token.admin, token.org10, token.org20, token.student]) {
        await get('/api/events/evt-101', t).expect(200);
        await get('/api/events/evt-101/sessions', t).expect(200);
        await get('/api/events/evt-101/sessions/ses-202', t).expect(200);
      }
    });
    it('draft: owner and ADMIN get 200', async () => {
      await get('/api/events/evt-108', token.org10).expect(200);
      await get('/api/events/evt-108', token.admin).expect(200);
    });
    it('draft: other organizer and STUDENT get 404 (event and sessions)', async () => {
      for (const t of [token.org20, token.student]) {
        await get('/api/events/evt-108', t).expect(404);
        await get('/api/events/evt-108/sessions', t).expect(404);
      }
    });
    it('draft is hidden from lists and /upcoming for non-owners, shown to the owner', async () => {
      const ids = async (url: string, t: string) => {
        const body = (await get(url, t).expect(200)).body;
        return (body.items ?? body).map((e: { id: string }) => e.id);
      };
      expect(await ids('/api/events?limit=100', token.student)).not.toContain('evt-108');
      expect(await ids('/api/events?limit=100', token.org20)).not.toContain('evt-108');
      expect(await ids('/api/events/upcoming', token.student)).not.toContain('evt-108');
      expect(await ids('/api/events?limit=100', token.org10)).toContain('evt-108');
      expect(await ids('/api/events?limit=100', token.admin)).toContain('evt-108');
    });
    it('"draft that is not yours" looks identical to "does not exist"', async () => {
      const draft = await get('/api/events/evt-108', token.student);
      const missing = await get('/api/events/evt-999', token.student);
      expect(draft.status).toBe(404);
      expect(draft.body.message.replace('evt-108', 'ID')).toBe(
        missing.body.message.replace('evt-999', 'ID'),
      );
    });
  });
});
