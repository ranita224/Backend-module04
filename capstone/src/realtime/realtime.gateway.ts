import { Logger, UseFilters, UsePipes, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';
import { IsUUID } from 'class-validator';
import type { Namespace, Socket } from 'socket.io';
import type { AuthUser } from '../auth/auth-user.type.js';
import { DomainEvents } from '../common/domain-events.js';
import type {
  EventCancelledPayload,
  EventUpdatedPayload,
  SeatsChangedPayload,
} from '../common/domain-events.js';
import { parseOrigins } from '../config/env.js';
import { EventsService } from '../events/events.service.js';
import { UsersService } from '../users/users.service.js';
import { WsExceptionsFilter } from './ws-exceptions.filter.js';

class SubscribeDto {
  @IsUUID()
  eventId: string;
}

type AuthedSocket = Socket & { data: { user?: AuthUser } };

const room = (eventId: string) => `event:${eventId}`;

/**
 * REAL-TIME feature: clients watch the live seat count of an event.
 *
 *  connect  : handshake `auth: { token: <access JWT> }`  (invalid => disconnected)
 *  emit     : 'event:subscribe'   { eventId }   -> ack { ok, seatsLeft, ... }
 *  receive  : 'seats:updated' | 'event:updated' | 'event:cancelled'
 *
 * The gateway only LISTENS to domain events; Events/Registrations know nothing about sockets.
 */
@UseFilters(WsExceptionsFilter)
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }))
@WebSocketGateway({
  namespace: 'events',
  cors: { origin: parseOrigins(process.env.CORS_ORIGINS), credentials: false },
})
export class RealtimeGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  private server: Namespace;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly users: UsersService,
    private readonly events: EventsService,
  ) {}

  /** Same rule as HTTP: no valid access token => no connection. The token is never read from the URL. */
  async handleConnection(client: AuthedSocket): Promise<void> {
    const token: unknown = client.handshake.auth?.token;
    try {
      if (
        typeof token !== 'string' ||
        token.length === 0 ||
        token.length > 2048
      ) {
        throw new Error('missing token');
      }
      const payload = await this.jwt.verifyAsync<{ sub: string }>(token, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        algorithms: ['HS256'],
      });
      const user = await this.users.findById(payload.sub);
      if (!user) throw new Error('unknown user');
      client.data.user = { id: user.id, email: user.email, role: user.role };
      this.logger.log(`Socket ${client.id} connected as ${user.id}`);
    } catch {
      this.logger.warn(`Socket ${client.id} rejected: invalid token`);
      client.emit('exception', { status: 'error', message: 'Unauthorized' });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket): void {
    this.logger.log(`Socket ${client.id} disconnected`);
  }

  @SubscribeMessage('event:subscribe')
  async subscribe(
    @ConnectedSocket() client: AuthedSocket,
    @MessageBody() body: SubscribeDto,
  ) {
    const user = client.data.user;
    if (!user) throw new WsException('Unauthorized');
    const event = await this.events.getVisibleOrThrow(body.eventId, user); // same visibility rules as HTTP
    await client.join(room(event.id));
    return {
      ok: true,
      eventId: event.id,
      capacity: event.capacity,
      seatsTaken: event.seatsTaken,
      seatsLeft: event.capacity - event.seatsTaken,
    };
  }

  @SubscribeMessage('event:unsubscribe')
  async unsubscribe(
    @ConnectedSocket() client: AuthedSocket,
    @MessageBody() body: SubscribeDto,
  ) {
    await client.leave(room(body.eventId));
    return { ok: true };
  }

  @OnEvent(DomainEvents.SEATS_CHANGED)
  onSeatsChanged(payload: SeatsChangedPayload): void {
    this.server?.to(room(payload.eventId)).emit('seats:updated', payload);
  }

  @OnEvent(DomainEvents.EVENT_UPDATED)
  onEventUpdated(payload: EventUpdatedPayload): void {
    this.server?.to(room(payload.eventId)).emit('event:updated', payload);
  }

  @OnEvent(DomainEvents.EVENT_CANCELLED)
  onEventCancelled(payload: EventCancelledPayload): void {
    this.server?.to(room(payload.eventId)).emit('event:cancelled', payload);
  }
}
