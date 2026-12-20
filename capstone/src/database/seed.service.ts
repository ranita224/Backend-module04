import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import bcrypt from 'bcrypt';
import { randomUUID } from 'node:crypto';
import { EventCategory, EventStatus } from '../events/event.types.js';
import { SEED_ORGANIZER_ID, SEED_USERS } from '../users/seed-users.js';
import { DatabaseService } from './database.service.js';

const DAY_MS = 86_400_000;

const SEED_EVENTS = [
  [
    'AI & Machine Learning Workshop',
    EventCategory.TECHNOLOGY,
    'Main Hall',
    7,
    40,
    EventStatus.PUBLISHED,
  ],
  [
    'Campus Football Derby',
    EventCategory.SPORTS,
    'Sports Ground',
    14,
    200,
    EventStatus.PUBLISHED,
  ],
  [
    'Career Fair 2027',
    EventCategory.CAREER,
    'Exhibition Center',
    21,
    500,
    EventStatus.PUBLISHED,
  ],
  [
    'Open Mic Night (draft)',
    EventCategory.ARTS,
    'Student Cafe',
    10,
    30,
    EventStatus.DRAFT,
  ],
] as const;

/**
 * Demo data (SEED_DEMO_DATA=true). Runs after every module has initialised, so the tables exist.
 * Safe to run on every start: users use ON CONFLICT DO NOTHING, and demo events are only
 * created while the events table is still empty (so a restart never duplicates them).
 */
@Injectable()
export class SeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SeedService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.get<boolean>('SEED_DEMO_DATA')) return;

    const rounds = this.config.getOrThrow<number>('BCRYPT_ROUNDS');
    const passwordHash = await bcrypt.hash(
      this.config.getOrThrow<string>('SEED_PASSWORD'),
      rounds,
    );

    await this.db.transaction(async (client) => {
      for (const user of SEED_USERS) {
        await this.db.query(
          `INSERT INTO users (id, email, full_name, role, password_hash)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT DO NOTHING`,
          [user.id, user.email, user.fullName, user.role, passwordHash],
          client,
        );
      }

      const [{ count }] = await this.db.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM events',
        [],
        client,
      );
      if (count > 0) return;

      for (const [
        title,
        category,
        location,
        inDays,
        capacity,
        status,
      ] of SEED_EVENTS) {
        await this.db.query(
          `INSERT INTO events
             (id, title, description, category, location, starts_at, capacity, status, organizer_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            randomUUID(),
            title,
            `${title}: seeded demo event for the Campus Events Hub.`,
            category,
            location,
            new Date(Date.now() + inDays * DAY_MS).toISOString(),
            capacity,
            status,
            SEED_ORGANIZER_ID,
          ],
          client,
        );
      }
    });
    this.logger.warn('Demo data ready (SEED_DEMO_DATA=true)');
  }
}
