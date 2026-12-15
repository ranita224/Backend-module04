import { Module } from '@nestjs/common';
import { EventPolicy } from './event.policy.js';
import { EventsController } from './events.controller.js';
import { EventsService } from './events.service.js';

@Module({
  controllers: [EventsController],
  providers: [EventsService, EventPolicy],
  exports: [EventsService],
})
export class EventsModule {}
