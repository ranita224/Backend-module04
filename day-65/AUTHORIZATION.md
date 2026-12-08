# Day 62 - Campus Fair authorization

Authentication (JWT) is unchanged. This adds **who may do what to which event/session**.

## Roles (lowercase in the JWT: `admin`, `organizer`, `student`)
| Role | Rule |
|---|---|
| ADMIN | create / update / delete any event, update sessions of any event |
| ORGANIZER | create events; update / delete / manage sessions **only** for events where `event.organizerId === req.user.id` |
| STUDENT | read only - every write is 403; cannot see unpublished events (404) |

## Where each check lives
| Layer | File | Job |
|---|---|---|
| Controller | `events.controller.ts` | reads params/body/`req.user`, calls the service |
| Role guard | `auth/guards/roles.guard.ts` | coarse role check (used on `POST /events`) |
| Policy | `events/policies/event.policy.ts` | the one place that decides: `canManage(user, event)` and `canView(user, event)` |
| Policy guard | `events/guards/event-policy.guard.ts` | loads event by `:id` then asks the policy |
| Service | `events.service.ts` | asks the policy again + session-belongs-to-event + date rules |

## Status codes
1. Event does not exist -> **404** (any role)
2. Student -> **403**
3. Organizer who is not the owner -> **404** (same message as a missing event, so existence is not revealed)
4. Session missing, or `session.eventId !== :id` -> **404**

The check order is event (404) -> policy (403/404) -> session (404), so a non-owner learns nothing about an event's sessions.

## Viewing (canView)
All event reads need a signed-in user (401 otherwise). A published event is visible to everyone; an unpublished one
(seed: `evt-108`, owner user-10) only to ADMIN and its owner. Anyone else gets **404** on the event, its sessions, and it
is left out of `GET /events` and `GET /events/upcoming`. `GET /events/published` stays public (published events only).

## Ownership is never taken from the body
`organizerId` is set from `req.user.id` on create. `UpdateEventDto` has no `organizerId`, and the global
`ValidationPipe(forbidNonWhitelisted)` rejects it with 400.

## Demo users (in-memory, password `Password123!`, not created in production)
`admin@campus.edu` (user-1), `organizer1@campus.edu` (user-10), `organizer2@campus.edu` (user-20), `student@campus.edu` (user-30).
Seed: evt-101 -> user-10, evt-102 -> user-20.

## Run
`npm install` -> `npm run start:dev` -> open `authz.http` and send the requests. `npm test` runs 38 tests.
