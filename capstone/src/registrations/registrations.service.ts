import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../auth/auth-user.type.js';
import { Paginated } from '../common/pagination.js';
import {
  DatabaseService,
  isUniqueViolation,
} from '../database/database.service.js';
import { EventStatus } from '../events/event.types.js';
import { EventsService } from '../events/events.service.js';
import { Registration } from './registration.types.js';

interface RegistrationRow {
  id: string;
  event_id: string;
  user_id: string;
  created_at: Date;
}

const toRegistration = (row: RegistrationRow): Registration => ({
  id: row.id,
  eventId: row.event_id,
  userId: row.user_id,
  createdAt: row.created_at.toISOString(),
});

const pageMeta = (total: number, page: number, limit: number) => ({
  total,
  page,
  limit,
  totalPages: Math.max(1, Math.ceil(total / limit)),
});

@Injectable()
export class RegistrationsService {
  private readonly logger = new Logger(RegistrationsService.name);

  constructor(
    private readonly events: EventsService,
    private readonly db: DatabaseService,
  ) {}

  /**
   * CONCURRENCY: "take a seat" and "record the registration" happen in ONE transaction.
   *  1. UPDATE events ... WHERE seats_taken < capacity  (atomic; the last seat cannot be sold twice)
   *  2. INSERT registration                             (UNIQUE (event_id, user_id) blocks duplicates)
   * If either step fails, the whole transaction rolls back, so a seat is never lost or leaked.
   */
  async register(eventId: string, user: AuthUser): Promise<Registration> {
    const event = await this.events.getVisibleOrThrow(eventId, user);

    if (event.status !== EventStatus.PUBLISHED) {
      throw new ConflictException('This event is not open for registration');
    }
    if (Date.parse(event.startsAt) <= Date.now()) {
      throw new ConflictException('This event has already started');
    }

    const { registration, updatedEvent } = await this.db.transaction(
      async (client) => {
        const updatedEvent = await this.events.reserveSeat(eventId, client); // throws 409 if full
        try {
          const [row] = await this.db.query<RegistrationRow>(
            `INSERT INTO registrations (id, event_id, user_id)
             VALUES ($1, $2, $3)
             RETURNING *`,
            [randomUUID(), eventId, user.id],
            client,
          );
          return { registration: toRegistration(row), updatedEvent };
        } catch (error) {
          if (isUniqueViolation(error)) {
            // The seat taken in step 1 is rolled back together with this transaction.
            throw new ConflictException(
              'You are already registered for this event',
            );
          }
          throw error;
        }
      },
    );

    this.events.publishSeats(updatedEvent); // after COMMIT, so listeners never see a rolled-back seat
    this.logger.log(`User ${user.id} registered for event ${eventId}`);
    return registration;
  }

  async cancel(eventId: string, user: AuthUser): Promise<void> {
    await this.events.getVisibleOrThrow(eventId, user);

    const updatedEvent = await this.db.transaction(async (client) => {
      const removed = await this.db.query(
        `DELETE FROM registrations
         WHERE event_id = $1 AND user_id = $2
         RETURNING id`,
        [eventId, user.id],
        client,
      );
      if (removed.length === 0) {
        throw new NotFoundException('You are not registered for this event');
      }
      return this.events.releaseSeat(eventId, client);
    });

    if (updatedEvent) this.events.publishSeats(updatedEvent);
    this.logger.log(
      `User ${user.id} cancelled registration for event ${eventId}`,
    );
  }

  /** Attendee list: only the event's organizer or an admin (personal data). */
  async listForEvent(
    eventId: string,
    user: AuthUser,
    page: number,
    limit: number,
  ): Promise<Paginated<unknown>> {
    await this.events.getManageableOrThrow(eventId, user);

    const [{ total }] = await this.db.query<{ total: number }>(
      'SELECT count(*)::int AS total FROM registrations WHERE event_id = $1',
      [eventId],
    );
    const rows = await this.db.query<{
      id: string;
      user_id: string;
      full_name: string;
      email: string;
      created_at: Date;
    }>(
      `SELECT r.id, r.user_id, u.full_name, u.email, r.created_at
       FROM registrations r
       JOIN users u ON u.id = r.user_id
       WHERE r.event_id = $1
       ORDER BY r.created_at, r.id
       LIMIT $2 OFFSET $3`,
      [eventId, limit, (page - 1) * limit],
    );
    return new Paginated(
      rows.map((r) => ({
        registrationId: r.id,
        userId: r.user_id,
        fullName: r.full_name,
        email: r.email,
        registeredAt: r.created_at.toISOString(),
      })),
      pageMeta(total, page, limit),
    );
  }

  async listMine(
    user: AuthUser,
    page: number,
    limit: number,
  ): Promise<Paginated<unknown>> {
    const [{ total }] = await this.db.query<{ total: number }>(
      'SELECT count(*)::int AS total FROM registrations WHERE user_id = $1',
      [user.id],
    );
    const rows = await this.db.query<RegistrationRow>(
      `SELECT * FROM registrations
       WHERE user_id = $1
       ORDER BY created_at, id
       LIMIT $2 OFFSET $3`,
      [user.id, limit, (page - 1) * limit],
    );
    // One query for all the events on this page (instead of one query per row).
    const visible = await this.events.findVisibleByIds(
      rows.map((r) => r.event_id),
      user,
    );
    return new Paginated(
      rows.map((r) => {
        const event = visible.get(r.event_id);
        return {
          registrationId: r.id,
          eventId: r.event_id,
          eventTitle: event?.title ?? null,
          startsAt: event?.startsAt ?? null,
          registeredAt: r.created_at.toISOString(),
        };
      }),
      pageMeta(total, page, limit),
    );
  }
}
