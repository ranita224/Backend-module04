import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.type.js';
import type { CreateEventDto } from './dto/create-event.dto.js';
import type { UpdateEventDto } from './dto/update-event.dto.js';
import type { UpdateSessionDto } from './dto/update-session.dto.js';
import { eventNotFound } from './events.errors.js';
import { EventAction, EventPolicy } from './policies/event.policy.js';
import type { FindEventsQueryDto } from './dto/find-events-query.dto.js';
import type {
  CampusEvent,
  EventSession,
  PaginatedResult,
} from './event.interface.js';
import { SEED_EVENTS, SEED_SESSIONS } from './events.data.js';

@Injectable()
export class EventsService {
  private readonly events: CampusEvent[] = [...SEED_EVENTS];
  private readonly sessions: EventSession[] = [...SEED_SESSIONS];
  private nextEventNumber = 109;

  constructor(private readonly policy: EventPolicy) {}

  findAll(
    user: AuthUser,
    query: FindEventsQueryDto,
  ): PaginatedResult<CampusEvent> {
    const {
      category,
      location,
      isPublished,
      search,
      dateFrom,
      dateTo,
      sortBy,
      order = 'asc',
      page = 1,
      limit = 5,
    } = query;

    const filtered = this.events.filter((event) => {
      if (!this.policy.canView(user, event)) return false;
      if (category && event.category.toLowerCase() !== category.toLowerCase()) {
        return false;
      }
      if (
        location &&
        !event.location.toLowerCase().includes(location.toLowerCase())
      ) {
        return false;
      }
      if (isPublished !== undefined && event.isPublished !== isPublished) {
        return false;
      }
      if (
        search &&
        !event.title.toLowerCase().includes(search.toLowerCase())
      ) {
        return false;
      }
      if (dateFrom && Date.parse(event.eventDate) < Date.parse(dateFrom)) {
        return false;
      }
      if (dateTo && Date.parse(event.eventDate) > Date.parse(dateTo)) {
        return false;
      }
      return true;
    });

    const sorted = sortBy
      ? [...filtered].sort((a, b) => {
          const direction = order === 'desc' ? -1 : 1;
          const result =
            sortBy === 'title'
              ? a.title.localeCompare(b.title)
              : Date.parse(a.eventDate) - Date.parse(b.eventDate);
          return result * direction;
        })
      : filtered;

    const total = sorted.length;
    const offset = (page - 1) * limit;
    const items = sorted.slice(offset, offset + limit);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  findUpcoming(user: AuthUser): CampusEvent[] {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    return this.events
      .filter((event) => this.policy.canView(user, event))
      .filter((event) => Date.parse(event.eventDate) >= startOfToday.getTime())
      .sort((a, b) => Date.parse(a.eventDate) - Date.parse(b.eventDate));
  }

  findPublished(): CampusEvent[] {
    return this.events.filter((event) => event.isPublished);
  }

  findOne(id: string): CampusEvent {
    const event = this.events.find((e) => e.id === id);
    if (!event) throw eventNotFound(id);
    return event;
  }

  /** Like findOne, but an event this user may not see is reported as 404. */
  findVisible(user: AuthUser, id: string): CampusEvent {
    const event = this.findOne(id);
    if (!this.policy.canView(user, event)) throw eventNotFound(id);
    return event;
  }

  findVisibleSessions(user: AuthUser, eventId: string): EventSession[] {
    this.findVisible(user, eventId);
    return this.findSessions(eventId);
  }

  findVisibleSession(
    user: AuthUser,
    eventId: string,
    sessionId: string,
  ): EventSession {
    this.findVisible(user, eventId);
    return this.findSession(eventId, sessionId);
  }

  findSessions(eventId: string): EventSession[] {
    this.findOne(eventId);
    return this.sessions.filter((s) => s.eventId === eventId);
  }

  findSession(eventId: string, sessionId: string): EventSession {
    this.findOne(eventId);
    const session = this.sessions.find(
      (s) => s.id === sessionId && s.eventId === eventId,
    );
    if (!session) {
      throw new NotFoundException(
        `Session "${sessionId}" was not found in event "${eventId}"`,
      );
    }
    return session;
  }

  create(actor: AuthUser, dto: CreateEventDto): CampusEvent {
    this.policy.authorize(actor, EventAction.CREATE);
    const event: CampusEvent = {
      id: `evt-${this.nextEventNumber++}`,
      title: dto.title.trim(),
      description: dto.description.trim(),
      location: dto.location.trim(),
      eventDate: new Date(dto.eventDate).toISOString(),
      category: dto.category.trim().toLowerCase(),
      isPublished: dto.isPublished ?? false,
      organizerId: actor.id,
    };
    this.events.push(event);
    return event;
  }

  update(actor: AuthUser, id: string, dto: UpdateEventDto): CampusEvent {
    const event = this.findOne(id);
    this.policy.authorize(actor, EventAction.UPDATE, event);

    if (dto.title !== undefined) event.title = dto.title.trim();
    if (dto.description !== undefined) event.description = dto.description.trim();
    if (dto.location !== undefined) event.location = dto.location.trim();
    if (dto.eventDate !== undefined) {
      event.eventDate = new Date(dto.eventDate).toISOString();
    }
    if (dto.category !== undefined) {
      event.category = dto.category.trim().toLowerCase();
    }
    if (dto.isPublished !== undefined) event.isPublished = dto.isPublished;

    return event;
  }

  remove(actor: AuthUser, id: string): { message: string } {
    const event = this.findOne(id);
    this.policy.authorize(actor, EventAction.DELETE, event);

    const index = this.events.findIndex((e) => e.id === id);
    this.events.splice(index, 1);

    for (let i = this.sessions.length - 1; i >= 0; i--) {
      if (this.sessions[i].eventId === id) this.sessions.splice(i, 1);
    }
    return { message: `Event "${id}" deleted` };
  }

  updateSession(
    actor: AuthUser,
    eventId: string,
    sessionId: string,
    dto: UpdateSessionDto,
  ): EventSession {
    const event = this.findOne(eventId);
    this.policy.authorize(actor, EventAction.MANAGE_SESSIONS, event);

    const session = this.findSession(eventId, sessionId);

    const startsAt = dto.startsAt ?? session.startsAt;
    const endsAt = dto.endsAt ?? session.endsAt;
    if (Date.parse(endsAt) <= Date.parse(startsAt)) {
      throw new BadRequestException('endsAt must be after startsAt');
    }

    if (dto.title !== undefined) session.title = dto.title.trim();
    if (dto.room !== undefined) session.room = dto.room.trim();
    if (dto.startsAt !== undefined) {
      session.startsAt = new Date(dto.startsAt).toISOString();
    }
    if (dto.endsAt !== undefined) {
      session.endsAt = new Date(dto.endsAt).toISOString();
    }

    return session;
  }
}
