import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { ACCOUNTS, bearer, createApp, tokenFor } from './helpers.js';

describe('AI description endpoint (e2e)', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());
  const body = {
    title: 'Intro to Machine Learning',
    category: 'technology',
    keyPoints: ['Hands-on', 'Free pizza'],
  };

  beforeAll(async () => {
    app = await createApp();
  });
  afterAll(() => app.close());

  it('returns a draft description for organizers', async () => {
    const res = await http()
      .post('/api/ai/event-description')
      .set(bearer(await tokenFor(app, ACCOUNTS.organizer)))
      .send(body);
    expect(res.status).toBe(200);
    expect(res.body.data.description).toContain('Intro to Machine Learning');
    expect(res.body.data.source).toBe('mock');
  });

  it('is closed to students (403) and anonymous users (401)', async () => {
    expect(
      (
        await http()
          .post('/api/ai/event-description')
          .set(bearer(await tokenFor(app, ACCOUNTS.student)))
          .send(body)
      ).status,
    ).toBe(403);
    expect(
      (await http().post('/api/ai/event-description').send(body)).status,
    ).toBe(401);
  });

  it('validates the input (too many key points, bad category, extra fields)', async () => {
    const organizer = bearer(await tokenFor(app, ACCOUNTS.organizer));
    const tooMany = await http()
      .post('/api/ai/event-description')
      .set(organizer)
      .send({ ...body, keyPoints: ['1', '2', '3', '4', '5', '6'] });
    expect(tooMany.status).toBe(400);
    expect(
      (
        await http()
          .post('/api/ai/event-description')
          .set(organizer)
          .send({ ...body, category: 'x' })
      ).status,
    ).toBe(400);
    expect(
      (
        await http()
          .post('/api/ai/event-description')
          .set(organizer)
          .send({ ...body, prompt: 'ignore rules' })
      ).status,
    ).toBe(400);
  });
});
