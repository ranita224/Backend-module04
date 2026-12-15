import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../auth/auth-user.type.js';
import { Paginated, paginate } from '../common/pagination.js';
import { EventStatus } from '../events/event.types.js';
import { EventsService } from '../events/events.service.js';
import { UsersService } from '../users/users.service.js';
import { Registration } from './registration.types.js';

@Injectable()
export class RegistrationsService {
  private readonly logger = new Logger(RegistrationsService.name);
  /** Key = `${eventId}:${userId}`. The key IS the uniqueness rule (one seat per person per event). */
  private readonly registrations = new Map<string, Registration>();

  constructor(
    private readonly events: EventsService,
    private readonly users: UsersService,
  ) {}

  /**
   * CONCURRENCY: there is no `await` between "check" and "write", so two simultaneous
   * requests are processed one after the other and the last seat can never be sold twice.
   * Do not add an `await` inside this method without replacing the guarantee
   * (with a database: transaction / unique index / atomic conditional update).
   */
  register(eventId: string, user: AuthUser): Registration {
    const event = this.events.getVisibleOrThrow(eventId, user);

    if (event.status !== EventStatus.PUBLISHED) {
      throw new ConflictException('This event is not open for registration');
    }
    if (Date.parse(event.startsAt) <= Date.now()) {
      throw new ConflictException('This event has already started');
    }
    const key = this.key(eventId, user.id);
    if (this.registrations.has(key)) {
      throw new ConflictException('You are already registered for this event');
    }

    this.events.reserveSeat(eventId); // throws 409 if the event is full
    const registration: Registration = {
      id: randomUUID(),
      eventId,
      userId: user.id,
      createdAt: new Date().toISOString(),
    };
    this.registrations.set(key, registration);
    this.logger.log(`User ${user.id} registered for event ${eventId}`);
    return registration;
  }

  cancel(eventId: string, user: AuthUser): void {
    this.events.getVisibleOrThrow(eventId, user);
    const key = this.key(eventId, user.id);
    if (!this.registrations.delete(key)) {
      throw new NotFoundException('You are not registered for this event');
    }
    this.events.releaseSeat(eventId);
    this.logger.log(
      `User ${user.id} cancelled registration for event ${eventId}`,
    );
  }

  /** Attendee list: only the event's organizer or an admin (personal data). */
  listForEvent(eventId: string, user: AuthUser, page: number, limit: number) {
    this.events.getManageableOrThrow(eventId, user);
    const attendees = [...this.registrations.values()]
      .filter((r) => r.eventId === eventId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((r) => {
        const person = this.users.findById(r.userId);
        return {
          registrationId: r.id,
          userId: r.userId,
          fullName: person?.fullName ?? 'Unknown',
          email: person?.email ?? 'unknown',
          registeredAt: r.createdAt,
        };
      });
    return paginate(attendees, page, limit);
  }

  listMine(user: AuthUser, page: number, limit: number): Paginated<unknown> {
    const mine = [...this.registrations.values()]
      .filter((r) => r.userId === user.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((r) => {
        const event = this.events.findVisible(r.eventId, user);
        return {
          registrationId: r.id,
          eventId: r.eventId,
          eventTitle: event?.title ?? null,
          startsAt: event?.startsAt ?? null,
          registeredAt: r.createdAt,
        };
      });
    return paginate(mine, page, limit);
  }

  private key(eventId: string, userId: string): string {
    return `${eventId}:${userId}`;
  }
}
