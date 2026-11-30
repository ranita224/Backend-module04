import { SetMetadata } from '@nestjs/common';
import type { EventAction } from '../policies/event.policy.js';

export const EVENT_ACTION_KEY = 'eventAction';

export const RequireEventAction = (action: EventAction) =>
  SetMetadata(EVENT_ACTION_KEY, action);
