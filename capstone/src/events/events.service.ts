import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../auth/auth-user.type.js';
import {
  DomainEvents,
  EventCancelledPayload,
  EventUpdatedPayload,
  SeatsChangedPayload,
} from '../common/domain-events.js';
import { Paginated, paginate } from '../common/pagination.js';
import { SEED_ORGANIZER_ID } from '../users/seed-users.js';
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

const toView = (event: CampusEvent): EventView => ({
  ...event,
  seatsLeft: event.capacity - event.seatsTaken,
});

/**
 * Business rules for events. In-memory (Map) on purpose.
 *
 * Methods are deliberately SYNCHRONOUS. JavaScript runs one piece of synchronous code at a
 * time, so "check capacity, then take a seat" can never be interleaved by another request.
 * With a real database the same guarantee needs a transaction or an atomic
 * `UPDATE ... WHERE seats_taken < capacity`.
 */
@Injectable()
export class EventsService implements OnModuleInit {
  private readonly logger = new Logger(EventsService.name);
  private readonly events = new Map<string, CampusEvent>();

  constructor(
    private readonly policy: EventPolicy,
    private readonly emitter: EventEmitter2,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    if (!this.config.get<boolean>('SEED_DEMO_DATA')) return;
    const day = 86_400_000;
    const seed = [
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
    for (const [title, category, location, inDays, capacity, status] of seed) {
      const now = new Date().toISOString();
      const event: CampusEvent = {
        id: randomUUID(),
        title,
        description: `${title}: seeded demo event for the Campus Events Hub.`,
        category,
        location,
        startsAt: new Date(Date.now() + inDays * day).toISOString(),
        capacity,
        seatsTaken: 0,
        status,
        organizerId: SEED_ORGANIZER_ID,
        hasPoster: false,
        createdAt: now,
        updatedAt: now,
      };
      this.events.set(event.id, event);
    }
    this.logger.warn(`Seeded ${seed.length} demo events (SEED_DEMO_DATA=true)`);
  }

  // ---------- queries ----------

  findAll(query: FindEventsQueryDto, user: AuthUser): Paginated<EventView> {
    const search = query.search?.toLowerCase();
    const now = Date.now();

    // 1) filter (visibility first: a user must never even count hidden events)
    const filtered = [...this.events.values()].filter(
      (e) =>
        this.policy.canView(user, e) &&
        (!query.category || e.category === query.category) &&
        (!query.status || e.status === query.status) &&
        (!query.upcoming || Date.parse(e.startsAt) > now) &&
        (!search ||
          e.title.toLowerCase().includes(search) ||
          e.description.toLowerCase().includes(search)),
    );

    // 2) sort a copy, 3) paginate: so `total` describes only the matching events
    const direction = query.order === 'desc' ? -1 : 1;
    const sorted = filtered.sort(
      (a, b) =>
        String(a[query.sortBy]).localeCompare(String(b[query.sortBy])) *
        direction,
    );
    const page = paginate(sorted, query.page, query.limit);
    return new Paginated(page.items.map(toView), page.meta);
  }

  findOne(id: string, user: AuthUser): EventView {
    return toView(this.getVisibleOrThrow(id, user));
  }

  /** Hidden events answer 404, exactly like missing ones, so their existence is never leaked. */
  getVisibleOrThrow(id: string, user: AuthUser): CampusEvent {
    const event = this.events.get(id);
    if (!event || !this.policy.canView(user, event)) {
      throw new NotFoundException(`Event "${id}" was not found`);
    }
    return event;
  }

  /** Same visibility rule, but returns undefined instead of throwing (for building lists). */
  findVisible(id: string, user: AuthUser): CampusEvent | undefined {
    const event = this.events.get(id);
    return event && this.policy.canView(user, event) ? event : undefined;
  }

  /** Visible but not yours to change => 403 (you can already see it, so 404 would be a lie). */
  getManageableOrThrow(id: string, user: AuthUser): CampusEvent {
    const event = this.getVisibleOrThrow(id, user);
    if (!this.policy.canManage(user, event)) {
      throw new ForbiddenException('You can only manage your own events');
    }
    return event;
  }

  // ---------- commands ----------

  create(dto: CreateEventDto, user: AuthUser): EventView {
    this.assertInFuture(dto.startsAt);
    const now = new Date().toISOString();
    const event: CampusEvent = {
      id: randomUUID(),
      title: dto.title,
      description: dto.description,
      category: dto.category,
      location: dto.location,
      startsAt: new Date(dto.startsAt).toISOString(),
      capacity: dto.capacity,
      seatsTaken: 0,
      status: EventStatus.DRAFT,
      organizerId: user.id, // taken from the verified token, never from the request body
      hasPoster: false,
      createdAt: now,
      updatedAt: now,
    };
    this.events.set(event.id, event);
    this.logger.log(`Event ${event.id} created by ${user.id}`);
    return toView(event);
  }

  update(id: string, dto: UpdateEventDto, user: AuthUser): EventView {
    const event = this.getManageableOrThrow(id, user);
    if (event.status === EventStatus.CANCELLED) {
      throw new ConflictException('A cancelled event can no longer be changed');
    }
    if (dto.startsAt !== undefined) this.assertInFuture(dto.startsAt);
    if (dto.capacity !== undefined && dto.capacity < event.seatsTaken) {
      throw new ConflictException(
        `Capacity cannot be lower than the ${event.seatsTaken} seats already taken`,
      );
    }

    const nextStatus = dto.status ?? event.status;
    if (
      nextStatus !== event.status &&
      !STATUS_TRANSITIONS[event.status].includes(nextStatus)
    ) {
      throw new ConflictException(
        `Cannot change status from ${event.status} to ${nextStatus}`,
      );
    }
    if (nextStatus === EventStatus.PUBLISHED) {
      this.assertInFuture(dto.startsAt ?? event.startsAt);
    }

    const { status: _status, startsAt, ...rest } = dto;
    Object.assign(event, rest, {
      ...(startsAt ? { startsAt: new Date(startsAt).toISOString() } : {}),
      status: nextStatus,
      updatedAt: new Date().toISOString(),
    });

    this.emitter.emit(DomainEvents.EVENT_UPDATED, {
      eventId: event.id,
      title: event.title,
      startsAt: event.startsAt,
      location: event.location,
      status: event.status,
    } satisfies EventUpdatedPayload);
    if (nextStatus === EventStatus.CANCELLED) {
      this.emitter.emit(DomainEvents.EVENT_CANCELLED, {
        eventId: event.id,
        title: event.title,
      } satisfies EventCancelledPayload);
    }
    this.emitSeats(event);
    return toView(event);
  }

  remove(id: string, user: AuthUser): void {
    const event = this.getManageableOrThrow(id, user);
    if (event.status === EventStatus.PUBLISHED && event.seatsTaken > 0) {
      throw new ConflictException(
        'Cancel this event instead: people are already registered',
      );
    }
    this.events.delete(id);
    this.logger.log(`Event ${id} deleted by ${user.id}`);
  }

  markPosterUploaded(id: string): void {
    const event = this.events.get(id);
    if (event) {
      event.hasPoster = true;
      event.updatedAt = new Date().toISOString();
    }
  }

  // ---------- seat accounting (used by RegistrationsService) ----------

  reserveSeat(id: string): CampusEvent {
    const event = this.events.get(id);
    if (!event) throw new NotFoundException(`Event "${id}" was not found`);
    if (event.seatsTaken >= event.capacity) {
      throw new ConflictException('This event is fully booked');
    }
    event.seatsTaken += 1;
    this.emitSeats(event);
    return event;
  }

  releaseSeat(id: string): void {
    const event = this.events.get(id);
    if (!event) return;
    event.seatsTaken = Math.max(0, event.seatsTaken - 1);
    this.emitSeats(event);
  }

  // ---------- helpers ----------

  private emitSeats(event: CampusEvent): void {
    this.emitter.emit(DomainEvents.SEATS_CHANGED, {
      eventId: event.id,
      capacity: event.capacity,
      seatsTaken: event.seatsTaken,
      seatsLeft: event.capacity - event.seatsTaken,
    } satisfies SeatsChangedPayload);
  }

  private assertInFuture(iso: string): void {
    if (Date.parse(iso) <= Date.now()) {
      throw new BadRequestException('startsAt must be in the future');
    }
  }
}
