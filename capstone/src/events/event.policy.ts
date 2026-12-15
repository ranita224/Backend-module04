import { Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.type.js';
import { Role } from '../auth/enums/role.enum.js';
import { CampusEvent, EventStatus } from './event.types.js';

/**
 * The ONE place that decides who may see or change an event.
 * Pure functions (no I/O), so they are trivial to unit-test and impossible to "forget" in a controller.
 */
@Injectable()
export class EventPolicy {
  /** Drafts are visible only to their owner and admins. Everything else is visible to any logged-in user. */
  canView(user: AuthUser, event: CampusEvent): boolean {
    if (user.role === Role.ADMIN) return true;
    if (event.status !== EventStatus.DRAFT) return true;
    return user.role === Role.ORGANIZER && event.organizerId === user.id;
  }

  /** Admins manage everything; organizers manage only their own events; students manage nothing. */
  canManage(user: AuthUser, event: CampusEvent): boolean {
    if (user.role === Role.ADMIN) return true;
    return user.role === Role.ORGANIZER && event.organizerId === user.id;
  }
}
