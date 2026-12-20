import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../auth/auth-user.type.js';
import {
  DomainEvents,
  EventCancelledPayload,
  EventUpdatedPayload,
  SeatsChangedPayload,
} from '../common/domain-events.js';
import { Paginated } from '../common/pagination.js';
import { DatabaseService, isUuid } from '../database/database.service.js';
import { CreateEventDto } from './dto/create-event.dto.js';
import { FindEventsQueryDto } from './dto/find-events-query.dto.js';
import { UpdateEventDto } from './dto/update-event.dto.js';
import { EventPolicy } from './event.policy.js';
import {
  CampusEvent,
  EventCategory,
  EventStatus,
  EventView,
  STATUS_TRANSITIONS,
} from './event.types.js';

/** One row of the `events` table (snake_case, as PostgreSQL stores it). */
interface EventRow {
  id: string;
  title: string;
  description: string;
  category: EventCategory;
  location: string;
  starts_at: Date;
  capacity: number;
  seats_taken: number;
  status: EventStatus;
  organizer_id: string;
  has_poster: boolean;
  created_at: Date;
  updated_at: Date;
}

const toEvent = (row: EventRow): CampusEvent => ({
  id: row.id,
  title: row.title,
  description: row.description,
  category: row.category,
  location: row.location,
  startsAt: row.starts_at.toISOString(),
  capacity: row.capacity,
  seatsTaken: row.seats_taken,
  status: row.status,
  organizerId: row.organizer_id,
  hasPoster: row.has_poster,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

const toView = (event: CampusEvent): EventView => ({
  ...event,
  seatsLeft: event.capacity - event.seatsTaken,
});

/** API field -> column. Only these names can ever reach an ORDER BY, so sorting cannot inject SQL. */
const SORT_COLUMNS = {
  startsAt: 'starts_at',
  title: 'title',
  createdAt: 'created_at',
} as const;

/** Escapes the characters that mean something to LIKE/ILIKE, so a search for "50%" finds "50%". */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, '\\$&');

/**
 * Business rules for events, stored in PostgreSQL.
 *
 * CONCURRENCY: two requests can now run at the same moment, so correctness comes from the
 * database, not from JavaScript being single-threaded:
 *  - taking a seat is ONE atomic statement: UPDATE ... WHERE seats_taken < capacity
 *  - edits/deletes lock the row (SELECT ... FOR UPDATE) inside a transaction
 *  - a CHECK constraint (seats_taken <= capacity) is the final safety net
 */
@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);

  constructor(
    private readonly policy: EventPolicy,
    private readonly emitter: EventEmitter2,
    private readonly db: DatabaseService,
  ) {}

  // ---------- queries ----------

  async findAll(
    query: FindEventsQueryDto,
    user: AuthUser,
  ): Promise<Paginated<EventView>> {
    const params: unknown[] = [];
    const where: string[] = [];

    // visibility first: a user must never even count hidden events
    where.push(this.policy.visibleSql(user, params));
    if (query.category) {
      params.push(query.category);
      where.push(`category = $${params.length}`);
    }
    if (query.status) {
      params.push(query.status);
      where.push(`status = $${params.length}`);
    }
    if (query.upcoming) where.push('starts_at > now()');
    if (query.search) {
      params.push(`%${escapeLike(query.search)}%`);
      where.push(
        `(title ILIKE $${params.length} OR description ILIKE $${params.length})`,
      );
    }
    const whereSql = where.join(' AND ');

    // `total` is computed with the same filters, so it describes only the matching events
    const [{ total }] = await this.db.query<{ total: number }>(
      `SELECT count(*)::int AS total FROM events WHERE ${whereSql}`,
      params,
    );

    const column = SORT_COLUMNS[query.sortBy];
    const direction = query.order === 'desc' ? 'DESC' : 'ASC';
    const rows = await this.db.query<EventRow>(
      `SELECT * FROM events
       WHERE ${whereSql}
       ORDER BY ${column} ${direction}, id
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, query.limit, (query.page - 1) * query.limit],
    );

    return new Paginated(
      rows.map((row) => toView(toEvent(row))),
      {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.max(1, Math.ceil(total / query.limit)),
      },
    );
  }

  async findOne(id: string, user: AuthUser): Promise<EventView> {
    return toView(await this.getVisibleOrThrow(id, user));
  }

  /** Hidden events answer 404, exactly like missing ones, so their existence is never leaked. */
  async getVisibleOrThrow(
    id: string,
    user: AuthUser,
    client?: PoolClient,
    lock = false,
  ): Promise<CampusEvent> {
    const event = await this.fetch(id, client, lock);
    if (!event || !this.policy.canView(user, event)) {
      throw new NotFoundException(`Event "${id}" was not found`);
    }
    return event;
  }

  /** Visible but not yours to change => 403 (you can already see it, so 404 would be a lie). */
  async getManageableOrThrow(
    id: string,
    user: AuthUser,
    client?: PoolClient,
    lock = false,
  ): Promise<CampusEvent> {
    const event = await this.getVisibleOrThrow(id, user, client, lock);
    if (!this.policy.canManage(user, event)) {
      throw new ForbiddenException('You can only manage your own events');
    }
    return event;
  }

  /** Visible events among `ids`, in one query (used to build "my registrations"). */
  async findVisibleByIds(
    ids: string[],
    user: AuthUser,
  ): Promise<Map<string, CampusEvent>> {
    if (ids.length === 0) return new Map();
    const params: unknown[] = [ids];
    const visible = this.policy.visibleSql(user, params);
    const rows = await this.db.query<EventRow>(
      `SELECT * FROM events WHERE id = ANY($1::uuid[]) AND ${visible}`,
      params,
    );
    return new Map(rows.map((row) => [row.id, toEvent(row)]));
  }

  // ---------- commands ----------

  async create(dto: CreateEventDto, user: AuthUser): Promise<EventView> {
    this.assertInFuture(dto.startsAt);
    const [row] = await this.db.query<EventRow>(
      `INSERT INTO events
         (id, title, description, category, location, starts_at, capacity, status, organizer_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [
        randomUUID(),
        dto.title,
        dto.description,
        dto.category,
        dto.location,
        new Date(dto.startsAt).toISOString(),
        dto.capacity,
        EventStatus.DRAFT,
        user.id, // taken from the verified token, never from the request body
      ],
    );
    this.logger.log(`Event ${row.id} created by ${user.id}`);
    return toView(toEvent(row));
  }

  async update(
    id: string,
    dto: UpdateEventDto,
    user: AuthUser,
  ): Promise<EventView> {
    const event = await this.db.transaction(async (client) => {
      // Lock the row: a registration cannot change seats_taken while we validate and write.
      const current = await this.getManageableOrThrow(id, user, client, true);
      if (current.status === EventStatus.CANCELLED) {
        throw new ConflictException(
          'A cancelled event can no longer be changed',
        );
      }
      if (dto.startsAt !== undefined) this.assertInFuture(dto.startsAt);
      if (dto.capacity !== undefined && dto.capacity < current.seatsTaken) {
        throw new ConflictException(
          `Capacity cannot be lower than the ${current.seatsTaken} seats already taken`,
        );
      }

      const nextStatus = dto.status ?? current.status;
      if (
        nextStatus !== current.status &&
        !STATUS_TRANSITIONS[current.status].includes(nextStatus)
      ) {
        throw new ConflictException(
          `Cannot change status from ${current.status} to ${nextStatus}`,
        );
      }
      if (nextStatus === EventStatus.PUBLISHED) {
        this.assertInFuture(dto.startsAt ?? current.startsAt);
      }

      // Build SET from a fixed list of columns: user input only ever supplies VALUES.
      const sets: string[] = [];
      const values: unknown[] = [id];
      const set = (column: string, value: unknown) => {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      };
      if (dto.title !== undefined) set('title', dto.title);
      if (dto.description !== undefined) set('description', dto.description);
      if (dto.category !== undefined) set('category', dto.category);
      if (dto.location !== undefined) set('location', dto.location);
      if (dto.capacity !== undefined) set('capacity', dto.capacity);
      if (dto.startsAt !== undefined) {
        set('starts_at', new Date(dto.startsAt).toISOString());
      }
      set('status', nextStatus);
      sets.push('updated_at = now()');

      const [row] = await this.db.query<EventRow>(
        `UPDATE events SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
        values,
        client,
      );
      return toEvent(row);
    });

    // Notify listeners only AFTER the transaction committed, so nobody hears about a rolled-back change.
    this.emitter.emit(DomainEvents.EVENT_UPDATED, {
      eventId: event.id,
      title: event.title,
      startsAt: event.startsAt,
      location: event.location,
      status: event.status,
    } satisfies EventUpdatedPayload);
    if (event.status === EventStatus.CANCELLED) {
      this.emitter.emit(DomainEvents.EVENT_CANCELLED, {
        eventId: event.id,
        title: event.title,
      } satisfies EventCancelledPayload);
    }
    this.publishSeats(event);
    return toView(event);
  }

  async remove(id: string, user: AuthUser): Promise<void> {
    await this.db.transaction(async (client) => {
      const event = await this.getManageableOrThrow(id, user, client, true);
      if (event.status === EventStatus.PUBLISHED && event.seatsTaken > 0) {
        throw new ConflictException(
          'Cancel this event instead: people are already registered',
        );
      }
      // registrations of a deleted event are removed by ON DELETE CASCADE
      await this.db.query('DELETE FROM events WHERE id = $1', [id], client);
    });
    this.logger.log(`Event ${id} deleted by ${user.id}`);
  }

  async markPosterUploaded(id: string): Promise<void> {
    await this.db.query(
      'UPDATE events SET has_poster = true, updated_at = now() WHERE id = $1',
      [id],
    );
  }

  // ---------- seat accounting (used by RegistrationsService, inside ITS transaction) ----------

  /**
   * Takes one seat with a single atomic statement. If two people race for the last seat,
   * PostgreSQL serialises the two UPDATEs on the row: the second one sees seats_taken = capacity,
   * matches zero rows, and gets the 409 below. No seat is ever sold twice.
   * Does NOT emit: the caller emits (publishSeats) after its transaction commits.
   */
  async reserveSeat(id: string, client: PoolClient): Promise<CampusEvent> {
    const [row] = await this.db.query<EventRow>(
      `UPDATE events SET seats_taken = seats_taken + 1
       WHERE id = $1 AND seats_taken < capacity
       RETURNING *`,
      [id],
      client,
    );
    if (row) return toEvent(row);

    // Zero rows: either the event does not exist or it is full. Tell the two apart.
    if (!(await this.fetch(id, client))) {
      throw new NotFoundException(`Event "${id}" was not found`);
    }
    throw new ConflictException('This event is fully booked');
  }

  async releaseSeat(
    id: string,
    client: PoolClient,
  ): Promise<CampusEvent | undefined> {
    const [row] = await this.db.query<EventRow>(
      `UPDATE events SET seats_taken = GREATEST(0, seats_taken - 1)
       WHERE id = $1
       RETURNING *`,
      [id],
      client,
    );
    return row ? toEvent(row) : undefined;
  }

  /** Tells live listeners (WebSocket) the new seat numbers. Call it after the commit. */
  publishSeats(event: CampusEvent): void {
    this.emitter.emit(DomainEvents.SEATS_CHANGED, {
      eventId: event.id,
      capacity: event.capacity,
      seatsTaken: event.seatsTaken,
      seatsLeft: event.capacity - event.seatsTaken,
    } satisfies SeatsChangedPayload);
  }

  // ---------- helpers ----------

  private async fetch(
    id: string,
    client?: PoolClient,
    lock = false,
  ): Promise<CampusEvent | undefined> {
    if (!isUuid(id)) return undefined;
    const [row] = await this.db.query<EventRow>(
      `SELECT * FROM events WHERE id = $1${lock ? ' FOR UPDATE' : ''}`,
      [id],
      client,
    );
    return row ? toEvent(row) : undefined;
  }

  private assertInFuture(iso: string): void {
    if (Date.parse(iso) <= Date.now()) {
      throw new BadRequestException('startsAt must be in the future');
    }
  }
}
