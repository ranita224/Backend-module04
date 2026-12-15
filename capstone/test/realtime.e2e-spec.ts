import { INestApplication } from '@nestjs/common';
import { AddressInfo } from 'node:net';
import { Socket, io } from 'socket.io-client';
import request from 'supertest';
import {
  ACCOUNTS,
  bearer,
  createApp,
  createPublishedEvent,
  newStudent,
  tokenFor,
} from './helpers.js';

const waitFor = <T>(socket: Socket, event: string, ms = 3000) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`timeout waiting for "${event}"`)),
      ms,
    );
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });

describe('Live seats over WebSocket (e2e)', () => {
  let app: INestApplication;
  let url: string;
  let organizer: string;
  const sockets: Socket[] = [];
  const http = () => request(app.getHttpServer());

  const connect = (token?: string) => {
    const s = io(`${url}/events`, {
      auth: token ? { token } : {},
      transports: ['websocket'],
      reconnection: false,
    });
    sockets.push(s);
    return s;
  };

  beforeAll(async () => {
    app = await createApp();
    await app.listen(0);
    url = `http://localhost:${(app.getHttpServer().address() as AddressInfo).port}`;
    organizer = await tokenFor(app, ACCOUNTS.organizer);
  });
  afterAll(async () => {
    sockets.forEach((s) => s.disconnect());
    await app.close();
  });

  it('disconnects clients without a valid token', async () => {
    const noToken = connect();
    await waitFor(noToken, 'disconnect');
    const badToken = connect('garbage');
    await waitFor(badToken, 'disconnect');
    expect(noToken.connected).toBe(false);
    expect(badToken.connected).toBe(false);
  });

  it('pushes seat changes to subscribers in real time', async () => {
    const eventId = await createPublishedEvent(app, organizer, { capacity: 2 });
    const watcher = connect(await tokenFor(app, ACCOUNTS.student));
    await waitFor(watcher, 'connect');

    const ack = await watcher.emitWithAck('event:subscribe', { eventId });
    expect(ack).toMatchObject({ ok: true, capacity: 2, seatsLeft: 2 });

    const update = waitFor<{ seatsLeft: number; seatsTaken: number }>(
      watcher,
      'seats:updated',
    );
    await http()
      .post(`/api/events/${eventId}/registrations`)
      .set(bearer(await newStudent(app, 1)))
      .expect(201);
    expect(await update).toMatchObject({
      eventId,
      seatsTaken: 1,
      seatsLeft: 1,
    });

    const cancelled = waitFor(watcher, 'event:cancelled');
    await http()
      .patch(`/api/events/${eventId}`)
      .set(bearer(organizer))
      .send({ status: 'cancelled' })
      .expect(200);
    expect(await cancelled).toMatchObject({ eventId });
  });

  it('does not let students subscribe to a hidden draft', async () => {
    const draft = (
      await http()
        .post('/api/events')
        .set(bearer(organizer))
        .send({
          title: 'Hidden Draft',
          description: 'Not published yet, nobody should see it.',
          category: 'arts',
          location: 'Somewhere',
          startsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
          capacity: 5,
        })
    ).body.data.id;

    const s = connect(await tokenFor(app, ACCOUNTS.student));
    await waitFor(s, 'connect');
    const failure = waitFor<{ message: string }>(s, 'exception');
    s.emit('event:subscribe', { eventId: draft });
    expect((await failure).message).toMatch(/not found/i);
  });

  it('rejects invalid payloads', async () => {
    const s = connect(await tokenFor(app, ACCOUNTS.student));
    await waitFor(s, 'connect');
    const failure = waitFor<{ message: string }>(s, 'exception');
    s.emit('event:subscribe', { eventId: 'not-a-uuid', extra: true });
    expect((await failure).message).toBe('Invalid payload');
  });
});
