import {
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import type { AuthUser } from '../auth/auth-user.type.js';
import { EventsService } from '../events/events.service.js';
import {
  MAX_INPUT_PIXELS,
  POSTER_MAX_SIZE,
  THUMB_MAX_SIZE,
} from './media.constants.js';

export type PosterSize = 'full' | 'thumb';

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);
  private readonly postersDir: string;

  constructor(
    private readonly events: EventsService,
    config: ConfigService,
  ) {
    this.postersDir = join(
      resolve(config.getOrThrow<string>('UPLOAD_DIR')),
      'posters',
    );
  }

  async savePoster(eventId: string, image: Buffer, user: AuthUser) {
    await this.events.getManageableOrThrow(eventId, user); // ownership BEFORE any disk work

    let full: Buffer;
    let thumb: Buffer;
    try {
      // sharp decodes in libuv's thread pool, so the event loop stays free for other requests.
      // Re-encoding to WebP also strips EXIF/GPS metadata and any payload hidden in the original file.
      const base = () =>
        sharp(image, {
          limitInputPixels: MAX_INPUT_PIXELS,
          failOn: 'error',
        }).rotate();
      [full, thumb] = await Promise.all([
        base()
          .resize({
            width: POSTER_MAX_SIZE,
            height: POSTER_MAX_SIZE,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .webp({ quality: 80 })
          .toBuffer(),
        base()
          .resize({
            width: THUMB_MAX_SIZE,
            height: THUMB_MAX_SIZE,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .webp({ quality: 70 })
          .toBuffer(),
      ]);
    } catch (error) {
      this.logger.warn(
        `Image processing failed for event ${eventId}: ${(error as Error).message}`,
      );
      throw new UnprocessableEntityException(
        'The image is corrupt or too large to process',
      );
    }

    // File names come from the (validated UUID) event id, never from the client's file name.
    await mkdir(this.postersDir, { recursive: true });
    await Promise.all([
      writeFile(this.filePath(eventId, 'full'), full),
      writeFile(this.filePath(eventId, 'thumb'), thumb),
    ]);
    await this.events.markPosterUploaded(eventId);
    this.logger.log(
      `Poster stored for event ${eventId} (${full.length} + ${thumb.length} bytes)`,
    );

    return {
      eventId,
      format: 'webp',
      fullBytes: full.length,
      thumbBytes: thumb.length,
    };
  }

  async readPoster(
    eventId: string,
    size: PosterSize,
    user: AuthUser,
  ): Promise<Buffer> {
    const event = await this.events.getVisibleOrThrow(eventId, user);
    if (!event.hasPoster)
      throw new NotFoundException('This event has no poster');
    try {
      return await readFile(this.filePath(eventId, size));
    } catch {
      throw new NotFoundException('This event has no poster');
    }
  }

  private filePath(eventId: string, size: PosterSize): string {
    return join(
      this.postersDir,
      `${eventId}${size === 'thumb' ? '.thumb' : ''}.webp`,
    );
  }
}
