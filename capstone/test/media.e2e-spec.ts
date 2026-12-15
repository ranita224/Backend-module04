import { INestApplication } from '@nestjs/common';
import { rm } from 'node:fs/promises';
import sharp from 'sharp';
import request from 'supertest';
import {
  ACCOUNTS,
  bearer,
  createApp,
  createPublishedEvent,
  tokenFor,
} from './helpers.js';

describe('Poster upload (e2e)', () => {
  let app: INestApplication;
  let organizer: string;
  let organizer2: string;
  let student: string;
  let eventId: string;
  const http = () => request(app.getHttpServer());

  const png = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: '#336699' } })
      .png()
      .toBuffer();

  beforeAll(async () => {
    app = await createApp();
    [organizer, organizer2, student] = await Promise.all([
      tokenFor(app, ACCOUNTS.organizer),
      tokenFor(app, ACCOUNTS.organizer2),
      tokenFor(app, ACCOUNTS.student),
    ]);
    eventId = await createPublishedEvent(app, organizer);
  });
  afterAll(async () => {
    await app.close();
    await rm(process.env.UPLOAD_DIR!, { recursive: true, force: true });
  });

  it('accepts a real image, resizes it to WebP and serves it back (full + thumb)', async () => {
    const res = await http()
      .post(`/api/events/${eventId}/poster`)
      .set(bearer(organizer))
      .attach('file', await png(3000, 2000), {
        filename: 'poster.png',
        contentType: 'image/png',
      });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ format: 'webp' });

    const full = await http()
      .get(`/api/events/${eventId}/poster`)
      .set(bearer(student))
      .buffer(true)
      .parse(binary);
    expect(full.status).toBe(200);
    expect(full.headers['content-type']).toBe('image/webp');
    const fullMeta = await sharp(full.body as Buffer).metadata();
    expect(fullMeta.format).toBe('webp');
    expect(Math.max(fullMeta.width!, fullMeta.height!)).toBe(1200); // downscaled from 3000

    const thumb = await http()
      .get(`/api/events/${eventId}/poster?size=thumb`)
      .set(bearer(student))
      .buffer(true)
      .parse(binary);
    const thumbMeta = await sharp(thumb.body as Buffer).metadata();
    expect(Math.max(thumbMeta.width!, thumbMeta.height!)).toBe(320);

    const event = await http()
      .get(`/api/events/${eventId}`)
      .set(bearer(student));
    expect(event.body.data.hasPoster).toBe(true);
  });

  it('REJECTS a non-image renamed to .png with a spoofed Content-Type (415)', async () => {
    const fake = Buffer.from(
      'MZ\x90\x00 this is really a Windows executable, not a picture',
    );
    const res = await http()
      .post(`/api/events/${eventId}/poster`)
      .set(bearer(organizer))
      .attach('file', fake, {
        filename: 'totally-a-photo.png',
        contentType: 'image/png',
      });
    expect(res.status).toBe(415);
    expect(res.body.error.message).toMatch(/real JPEG, PNG or WebP/);
  });

  it('rejects files above the 2 MB limit (413)', async () => {
    const big = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(3 * 1024 * 1024),
    ]);
    const res = await http()
      .post(`/api/events/${eventId}/poster`)
      .set(bearer(organizer))
      .attach('file', big, { filename: 'big.png', contentType: 'image/png' });
    expect(res.status).toBe(413);
    expect(res.body.success).toBe(false);
  });

  it('answers 422 for a file that has image magic bytes but cannot be decoded', async () => {
    const corrupt = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from('garbage'.repeat(20)),
    ]);
    const res = await http()
      .post(`/api/events/${eventId}/poster`)
      .set(bearer(organizer))
      .attach('file', corrupt, {
        filename: 'corrupt.png',
        contentType: 'image/png',
      });
    expect(res.status).toBe(422);
  });

  it('answers 400 when no file is sent', async () => {
    const res = await http()
      .post(`/api/events/${eventId}/poster`)
      .set(bearer(organizer));
    expect(res.status).toBe(400);
  });

  it('enforces auth, role and ownership', async () => {
    const file = await png(100, 100);
    const attach = (r: request.Test) =>
      r.attach('file', file, { filename: 'p.png', contentType: 'image/png' });

    expect(
      (await attach(http().post(`/api/events/${eventId}/poster`))).status,
    ).toBe(401);
    expect(
      (
        await attach(
          http().post(`/api/events/${eventId}/poster`).set(bearer(student)),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await attach(
          http().post(`/api/events/${eventId}/poster`).set(bearer(organizer2)),
        )
      ).status,
    ).toBe(403);
  });

  it('ignores a path-traversal file name: storage names come from the event id only', async () => {
    const res = await http()
      .post(`/api/events/${eventId}/poster`)
      .set(bearer(organizer))
      .attach('file', await png(50, 50), {
        filename: '../../../etc/passwd.png',
        contentType: 'image/png',
      });
    expect(res.status).toBe(201);
  });

  it('returns 404 for an event without a poster', async () => {
    const other = await createPublishedEvent(app, organizer);
    expect(
      (await http().get(`/api/events/${other}/poster`).set(bearer(student)))
        .status,
    ).toBe(404);
  });
});

function binary(
  res: NodeJS.ReadableStream,
  cb: (err: Error | null, body: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}
