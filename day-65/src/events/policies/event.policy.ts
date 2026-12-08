import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user.type.js';
import { Role } from '../../auth/enums/role.enum.js';
import { eventNotFound } from '../events.errors.js';
import type { CampusEvent } from '../event.interface.js';

export enum EventAction {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  // Sessions have no owner of their own: they use the parent event's owner.
  MANAGE_SESSIONS = 'manage_sessions',
}

/**
 * Pure decision functions: no data access, no HTTP, no request object.
 * `canManage` and `canView` are the only two ownership rules in the app.
 */
@Injectable()
export class EventPolicy {
  /** ADMIN: any event. ORGANIZER: only events they own. Everyone else: no. */
  canManage(user: AuthUser, event: CampusEvent): boolean {
    if (user.roles.includes(Role.ADMIN)) return true;
    if (user.roles.includes(Role.ORGANIZER)) {
      return event.organizerId === user.id;
    }
    return false;
  }

  /** Published events: everyone. Unpublished: ADMIN or the owner only. */
  canView(user: AuthUser, event: CampusEvent): boolean {
    return event.isPublished || this.canManage(user, event);
  }

  can(user: AuthUser, action: EventAction, event?: CampusEvent): boolean {
    if (action === EventAction.CREATE) {
      return (
        user.roles.includes(Role.ADMIN) || user.roles.includes(Role.ORGANIZER)
      );
    }
    return !!event && this.canManage(user, event);
  }

  /**
   * 403: this role may never do this (a student writing).
   * 404: the role may, but not on this event (organizer on someone else's),
   *      worded exactly like "event does not exist" so existence is hidden.
   */
  authorize(user: AuthUser, action: EventAction, event?: CampusEvent): void {
    if (this.can(user, action, event)) return;

    const canEverDoThis =
      user.roles.includes(Role.ADMIN) || user.roles.includes(Role.ORGANIZER);

    if (!canEverDoThis || !event) {
      throw new ForbiddenException('You do not have permission to do this');
    }

    throw eventNotFound(event.id);
  }
}
