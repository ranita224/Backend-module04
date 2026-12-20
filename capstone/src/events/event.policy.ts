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

  /**
   * SQL twin of canView(): the SAME rule written as a WHERE fragment, so hidden events are
   * filtered inside PostgreSQL and are never even counted in `total`.
   * Values go into `params` and are referenced as $n (never pasted into the SQL text).
   * `column` is a fixed, trusted prefix such as "e." (never user input).
   */
  visibleSql(user: AuthUser, params: unknown[], column = ''): string {
    if (user.role === Role.ADMIN) return 'TRUE';
    if (user.role === Role.ORGANIZER) {
      params.push(user.id);
      return `(${column}status <> 'draft' OR ${column}organizer_id = $${params.length})`;
    }
    return `${column}status <> 'draft'`;
  }

  /** Admins manage everything; organizers manage only their own events; students manage nothing. */
  canManage(user: AuthUser, event: CampusEvent): boolean {
    if (user.role === Role.ADMIN) return true;
    return user.role === Role.ORGANIZER && event.organizerId === user.id;
  }
}
