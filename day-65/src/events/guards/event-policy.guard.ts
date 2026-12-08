import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthUser } from '../../auth/auth-user.type.js';
import { EVENT_ACTION_KEY } from '../decorators/event-action.decorator.js';
import { EventsService } from '../events.service.js';
import { EventAction, EventPolicy } from '../policies/event.policy.js';

@Injectable()
export class EventPolicyGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly events: EventsService,
    private readonly policy: EventPolicy,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const action = this.reflector.get<EventAction | undefined>(
      EVENT_ACTION_KEY,
      context.getHandler(),
    );
    if (!action) return true;

    const req = context
      .switchToHttp()
      .getRequest<{ user?: AuthUser; params: { id: string } }>();
    if (!req.user) throw new UnauthorizedException();

    const event = this.events.findOne(req.params.id);
    this.policy.authorize(req.user, action, event);
    return true;
  }
}
