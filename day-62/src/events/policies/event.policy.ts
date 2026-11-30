import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../../auth/auth-user.type.js';
import { Role } from '../../auth/enums/role.enum.js';
import { eventNotFound } from '../events.errors.js';
import type { CampusEvent } from '../event.interface.js';

export enum EventAction {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',

  MANAGE_SESSIONS = 'manage_sessions',
}

@Injectable()
export class EventPolicy {
  can(user: AuthUser, action: EventAction, event?: CampusEvent): boolean {
    if (user.roles.includes(Role.ADMIN)) return true;

    if (user.roles.includes(Role.ORGANIZER)) {
      if (action === EventAction.CREATE) return true;
      return !!event && event.organizerId === user.id;
    }

    return false;
  }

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
