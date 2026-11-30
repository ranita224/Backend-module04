import { Module } from '@nestjs/common';
import { EventsController } from './events.controller.js';
import { EventsService } from './events.service.js';
import { EventPolicyGuard } from './guards/event-policy.guard.js';
import { EventPolicy } from './policies/event.policy.js';

@Module({
  controllers: [EventsController],
  providers: [EventsService, EventPolicy, EventPolicyGuard],
})
export class EventsModule {}
