/**
 * Names and payloads of in-process domain events.
 * Feature modules emit these without knowing who listens (e.g. the WebSocket gateway),
 * which keeps the dependency arrows one-way and avoids circular imports.
 */
export const DomainEvents = {
  SEATS_CHANGED: 'event.seats.changed',
  EVENT_UPDATED: 'event.updated',
  EVENT_CANCELLED: 'event.cancelled',
} as const;

export interface SeatsChangedPayload {
  eventId: string;
  capacity: number;
  seatsTaken: number;
  seatsLeft: number;
}

export interface EventUpdatedPayload {
  eventId: string;
  title: string;
  startsAt: string;
  location: string;
  status: string;
}

export interface EventCancelledPayload {
  eventId: string;
  title: string;
}
