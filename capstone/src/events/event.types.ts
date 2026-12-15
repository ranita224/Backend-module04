export enum EventCategory {
  TECHNOLOGY = 'technology',
  SPORTS = 'sports',
  ARTS = 'arts',
  CAREER = 'career',
  SOCIAL = 'social',
  ACADEMIC = 'academic',
}

export enum EventStatus {
  DRAFT = 'draft',
  PUBLISHED = 'published',
  CANCELLED = 'cancelled',
}

export interface CampusEvent {
  id: string;
  title: string;
  description: string;
  category: EventCategory;
  location: string;
  startsAt: string; // ISO 8601, UTC
  capacity: number;
  seatsTaken: number;
  status: EventStatus;
  organizerId: string;
  hasPoster: boolean;
  createdAt: string;
  updatedAt: string;
}

/** What the API returns: the stored event plus derived fields. */
export interface EventView extends CampusEvent {
  seatsLeft: number;
}

/** Allowed status changes. CANCELLED is final. */
export const STATUS_TRANSITIONS: Record<EventStatus, EventStatus[]> = {
  [EventStatus.DRAFT]: [EventStatus.PUBLISHED, EventStatus.CANCELLED],
  [EventStatus.PUBLISHED]: [EventStatus.CANCELLED],
  [EventStatus.CANCELLED]: [],
};
