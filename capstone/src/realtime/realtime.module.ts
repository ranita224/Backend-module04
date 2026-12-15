import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { EventsModule } from '../events/events.module.js';
import { UsersModule } from '../users/users.module.js';
import { RealtimeGateway } from './realtime.gateway.js';

@Module({
  imports: [JwtModule.register({}), EventsModule, UsersModule],
  providers: [RealtimeGateway],
})
export class RealtimeModule {}
