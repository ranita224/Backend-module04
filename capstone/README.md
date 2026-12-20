# Campus Events Hub API

NestJS capstone project. A backend where **organizers** publish campus events, **students** register for a seat,
everyone sees **live seat counts**, organizers upload **posters**, and an **AI** helper drafts event descriptions.

Data is stored in **PostgreSQL** (via the `pg` driver, plain parameterised SQL). Restarting the server keeps the data.

## Set up PostgreSQL (once)

1. Install PostgreSQL and remember the password you chose for the `postgres` user.
2. Create the databases (the names are your choice, they only have to match `DATABASE_URL`). With **pgAdmin**:
   right-click _Databases_ > _Create_ > _Database_. Or with `psql`:

```sql
CREATE DATABASE campus_events;   -- the app's data
CREATE DATABASE campus_test;     -- used only by `npm test` (its tables are wiped on every run)
```

3. Put your password in `.env` (next section) as `DATABASE_URL`.

If `npm test` is not needed, you can skip `campus_test`.

**You do not run any SQL for the tables.** At startup the app creates `users`, `events` and `registrations` if they
are missing (`src/database/schema.ts`). Seeing them: pgAdmin > `campus_events` > Schemas > public > Tables, or
`psql -d campus_events -c "SELECT * FROM events;"`.

## Quick start

```bash
npm install
cp .env.example .env        # PowerShell or cmd: copy .env.example .env
# edit .env: set DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@localhost:5432/campus_events
npm run start:dev
```

- API: `http://localhost:3000/api`
- Swagger UI (try every endpoint): `http://localhost:3000/docs`
- Also included: `requests.http` (VS Code "REST Client" extension).

`.env.example` has working **development** values (demo data on, AI in mock mode, so no keys needed). The only
thing you must edit is the password inside `DATABASE_URL`. For anything real, generate your own secrets:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

### Demo accounts (only when `SEED_DEMO_DATA=true`, password = `SEED_PASSWORD`, default `ChangeMe123`)

| Email                 | Role                                 |
| --------------------- | ------------------------------------ |
| admin@campus.edu      | admin                                |
| organizer@campus.edu  | organizer (owns the 4 seeded events) |
| organizer2@campus.edu | organizer                            |
| student@campus.edu    | student                              |

Demo users are inserted once (`ON CONFLICT DO NOTHING`) and the 4 demo events only when the events table is empty, so
restarting the server never duplicates them.

### Scripts

| Command                                | What it does                                                     |
| -------------------------------------- | ---------------------------------------------------------------- |
| `npm run start:dev`                    | run with auto-reload                                             |
| `npm run build` / `npm run start:prod` | compile to `dist/` and run it                                    |
| `npm test`                             | 90+ unit and end-to-end tests (needs the `campus_test` database) |
| `npm run lint`                         | oxlint (0 warnings)                                              |

## Environment variables

Validated at startup (`src/config/env.ts`). The app **refuses to boot** with missing or weak secrets.

| Variable                                             | Default                         | Meaning                                         |
| ---------------------------------------------------- | ------------------------------- | ----------------------------------------------- |
| `NODE_ENV`                                           | development                     | `development`, `production` or `test`           |
| `PORT`                                               | 3000                            | HTTP port                                       |
| `DATABASE_URL`                                       | required                        | `postgresql://USER:PASSWORD@HOST:PORT/DATABASE` |
| `DATABASE_POOL_MAX`                                  | 10                              | maximum simultaneous database connections       |
| `DATABASE_SSL`                                       | false                           | `true` for hosted databases that require SSL    |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`           | required                        | 32+ chars, must differ                          |
| `JWT_ACCESS_TTL_SECONDS` / `JWT_REFRESH_TTL_SECONDS` | 900 / 604800                    | token lifetimes (15 min / 7 days)               |
| `BCRYPT_ROUNDS`                                      | 12                              | password hashing cost                           |
| `CORS_ORIGINS`                                       | empty                           | comma-separated allowed browser origins         |
| `THROTTLE_TTL_MS` / `THROTTLE_LIMIT`                 | 60000 / 60                      | global rate limit per IP                        |
| `AUTH_THROTTLE_LIMIT`                                | 5                               | login/register/refresh attempts per window      |
| `AI_THROTTLE_LIMIT`                                  | 5                               | AI calls per window                             |
| `AI_MODE`                                            | mock                            | `mock` (offline) or `live` (Anthropic API)      |
| `AI_API_KEY` / `AI_MODEL` / `AI_TIMEOUT_MS`          | empty / claude-haiku-5-5 / 8000 | live AI settings                                |
| `UPLOAD_DIR`                                         | ./uploads                       | where processed posters are stored              |
| `SWAGGER_ENABLED`                                    | true (false in production)      | serve `/docs`                                   |
| `SEED_DEMO_DATA` / `SEED_PASSWORD`                   | false / empty                   | demo users and events (blocked in production)   |

## Architecture

```
src/
  main.ts, app.setup.ts, app.module.ts   bootstrap, helmet/CORS/Swagger, global guards/pipe/filter/interceptor
  config/        env validation
  database/      PostgreSQL pool, schema (tables + constraints), demo-data seeding
  common/        middleware, exception filter, response interceptor, pagination, domain events
  auth/          register, login, refresh, logout, JWT strategy, guards, decorators
  users/         users table, /users/me, admin user management
  events/        event CRUD + visibility/ownership policy + seat accounting
  registrations/ RSVP with capacity, attendee list
  media/         poster upload (size + magic-byte check + sharp)
  realtime/      Socket.IO gateway for live seats
  ai/            AI description endpoint (timeout, error mapping, back-pressure)
```

Seven feature modules, each with its own controller (or gateway) and service, plus a global `DatabaseModule` that
every service uses. **Controllers only do HTTP**; rules live in services. Dependency arrows only point one way
(`auth -> users`, `registrations -> events`, `media -> events`, `realtime -> events, users`), and `events` talks to
`realtime` through **domain events** (`EventEmitter`) so there are no circular dependencies. Domain events are emitted
only **after** the database transaction has committed, so a live listener never hears about a rolled-back change.

## Database

PostgreSQL, accessed with the `pg` driver and plain SQL (no ORM). The tables are created at startup by
`src/database/schema.ts` using `CREATE TABLE IF NOT EXISTS`.

```
users ──< events            events.organizer_id  -> users.id
users ──< registrations     registrations.user_id  -> users.id        (ON DELETE CASCADE)
events ──< registrations    registrations.event_id -> events.id       (ON DELETE CASCADE)
```

| Table           | Main columns                                                                                                                                                     | Rules enforced by PostgreSQL itself                                                                               |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `users`         | `id` (uuid), `email`, `full_name`, `role`, `password_hash`, `refresh_token_hash`, `created_at`                                                                   | `email` UNIQUE; `role` is admin, organizer or student                                                             |
| `events`        | `id`, `title`, `description`, `category`, `location`, `starts_at`, `capacity`, `seats_taken`, `status`, `organizer_id`, `has_poster`, `created_at`, `updated_at` | `capacity > 0`; `seats_taken >= 0` and `seats_taken <= capacity`; `category` and `status` limited to known values |
| `registrations` | `id`, `event_id`, `user_id`, `created_at`                                                                                                                        | UNIQUE `(event_id, user_id)`: one seat per person per event                                                       |

How the code uses it:

- Every query is **parameterised** (`$1`, `$2`). Values are never concatenated into SQL text.
- **Taking a seat** is one transaction: an atomic `UPDATE ... WHERE seats_taken < capacity` and an `INSERT` into
  `registrations`. If either fails, both roll back.
- **Editing or deleting an event** locks the row (`SELECT ... FOR UPDATE`) so a registration cannot change the seat count
  between the checks and the write.
- Listing, filtering, sorting and paging happen in SQL (`WHERE`, `ORDER BY`, `LIMIT/OFFSET`). Draft visibility is part of
  the same `WHERE`, so hidden drafts are not even counted in `total`.
- Poster **image files** are stored on disk in `UPLOAD_DIR`, not in the database; the `events.has_poster` column only
  records that one exists.

Reset your data (the tables are re-created and the demo data re-seeded at the next start):

```sql
DROP TABLE registrations, events, users;
```

### Request lifecycle: where each piece sits and why

```
Request > Middleware > Guards > Interceptor > Pipe > Handler > Interceptor > Response
                                  (any error) -> Exception filter
```

| Piece            | File                                                      | Job                                                       |
| ---------------- | --------------------------------------------------------- | --------------------------------------------------------- |
| Middleware       | `common/middleware/request-logger.middleware.ts`          | needs no user or route knowledge: request id + access log |
| Guard 1          | `HttpThrottlerGuard`                                      | rate limit before spending any CPU on auth                |
| Guard 2          | `auth/guards/jwt-auth.guard.ts`                           | is the caller logged in? (global, `@Public()` opts out)   |
| Guard 3          | `auth/guards/roles.guard.ts`                              | is the role allowed? (`@Roles()`)                         |
| Interceptor      | `common/interceptors/response.interceptor.ts`             | wraps the result on the way out                           |
| Pipes            | global `ValidationPipe`, `ParseUUIDPipe`, `ImageFilePipe` | validate/transform input                                  |
| Exception filter | `common/filters/all-exceptions.filter.ts`                 | one error format, no stack traces                         |

Ownership rules (who can see/edit _this_ event) are in `events/event.policy.ts`, not in controllers.

### Response format

```json
{
  "success": true,
  "data": {},
  "meta": { "total": 8, "page": 1, "limit": 10, "totalPages": 1 }
}
```

```json
{
  "success": false,
  "error": {
    "statusCode": 400,
    "code": "VALIDATION_FAILED",
    "message": "Validation failed",
    "details": ["title must be longer than or equal to 3 characters"],
    "path": "/api/events",
    "timestamp": "2026-12-14T21:00:00.000Z",
    "requestId": "..."
  }
}
```

## Endpoints

All routes need `Authorization: Bearer <accessToken>` unless marked public.

| Method | Path                                      | Who              | Notes                                                            |
| ------ | ----------------------------------------- | ---------------- | ---------------------------------------------------------------- |
| GET    | `/api/health`                             | public           | liveness                                                         |
| POST   | `/api/auth/register`                      | public           | creates a **student**, 201                                       |
| POST   | `/api/auth/login`                         | public           | returns access + refresh token                                   |
| POST   | `/api/auth/refresh`                       | public           | rotates refresh token                                            |
| POST   | `/api/auth/logout`                        | any              | revokes refresh token                                            |
| GET    | `/api/users/me`                           | any              | own profile                                                      |
| GET    | `/api/users`                              | admin            | paginated                                                        |
| PATCH  | `/api/users/:id/role`                     | admin            | not on yourself                                                  |
| GET    | `/api/events`                             | any              | `category, status, search, upcoming, sortBy, order, page, limit` |
| GET    | `/api/events/:id`                         | any              | drafts only for owner/admin (else 404)                           |
| POST   | `/api/events`                             | organizer, admin | created as `draft`, 201                                          |
| PATCH  | `/api/events/:id`                         | owner, admin     | edit, `status: published/cancelled`                              |
| DELETE | `/api/events/:id`                         | owner, admin     | 204; 409 if people are registered                                |
| POST   | `/api/events/:id/registrations`           | any              | take a seat, 201; 409 duplicate/full/closed                      |
| DELETE | `/api/events/:id/registrations/me`        | any              | cancel, 204                                                      |
| GET    | `/api/events/:id/registrations`           | owner, admin     | attendee list (personal data)                                    |
| GET    | `/api/registrations/me`                   | any              | my registrations                                                 |
| POST   | `/api/events/:id/poster`                  | owner, admin     | multipart field `file`, JPEG/PNG/WebP, max 2 MB                  |
| GET    | `/api/events/:id/poster?size=full\|thumb` | any              | WebP image                                                       |
| POST   | `/api/ai/event-description`               | organizer, admin | `{ title, category, keyPoints? }`                                |

### WebSocket (Socket.IO, namespace `/events`)

```js
const socket = io('http://localhost:3000/events', { auth: { token: accessToken } });
const ack = await socket.emitWithAck('event:subscribe', { eventId });   // { ok, seatsLeft, ... }
socket.on('seats:updated', (p) => console.log(p));    // { eventId, capacity, seatsTaken, seatsLeft }
socket.on('event:updated', ...); socket.on('event:cancelled', ...);
socket.on('exception', (e) => console.log(e.message));
```

### Status codes used

200 OK, 201 created, 204 deleted, 400 validation, 401 not logged in / bad token, 403 role or ownership,
404 not found (also for hidden drafts), 409 conflict (duplicate, full, bad status change), 413 file too big,
415 not a real image, 422 undecodable image, 429 rate limited, 502/503/504 AI problems.

## Security: threats considered and how each is stopped

| Threat                                    | Defence                                                                                                                                                                                                                |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Secrets leaked in Git                     | `.env` is git-ignored; only `.env.example` (placeholders) is committed; app refuses weak/placeholder secrets in production                                                                                             |
| Stolen database / plain-text passwords    | bcrypt (cost 12), never returned: responses use `toPublicUser`, tests assert no `password`/`hash` in bodies                                                                                                            |
| bcrypt 72-byte truncation                 | passwords limited to 8-72 chars by DTO                                                                                                                                                                                 |
| Brute-force login                         | 5 attempts/min on `/auth/*`, 60/min globally (429)                                                                                                                                                                     |
| User enumeration                          | same 401 message for unknown email and wrong password; a dummy hash keeps timing equal                                                                                                                                 |
| Forged / expired / wrong-algorithm tokens | HS256 pinned, expiry enforced (15 min), separate secrets for access and refresh tokens                                                                                                                                 |
| Stolen refresh token                      | rotation on every refresh; reusing an old token revokes the session; stored only as sha256                                                                                                                             |
| Role changes not applying                 | role is read from the database on every request, not from the token                                                                                                                                                    |
| Privilege escalation via body             | `whitelist + forbidNonWhitelisted`: `role`, `organizerId`, etc. in a body give 400; new accounts are always students                                                                                                   |
| Unprotected routes                        | global JWT guard: every route is private unless it says `@Public()`                                                                                                                                                    |
| Accessing other people's data (IDOR)      | `EventPolicy`; hidden drafts answer 404 like missing ones; attendee lists only for owner/admin                                                                                                                         |
| Injection / garbage input                 | DTO validation on every body and query; `ParseUUIDPipe` on ids; **every SQL query is parameterised** (`$1, $2`), sort columns come from a fixed whitelist, `LIKE` wildcards are escaped; no HTML is built from input   |
| Malicious file upload                     | 2 MB limit, magic-byte check (not extension, not Content-Type), sharp re-encodes to WebP (strips metadata and hidden payloads), pixel cap against decompression bombs, server-generated file names (no path traversal) |
| Overselling seats (race condition)        | one atomic `UPDATE ... WHERE seats_taken < capacity` inside a transaction, plus `CHECK (seats_taken <= capacity)` and `UNIQUE (event_id, user_id)` in the database; tested with 12 simultaneous requests               |
| AI abuse / cost / slowness                | 5 calls/min, role-restricted, 8 s timeout, max 3 in flight, output cleaned and capped, prompt fences user text                                                                                                         |
| Prompt injection                          | user text is treated as data in `<event>` tags, angle brackets stripped, AI output is never executed or trusted                                                                                                        |
| XSS / clickjacking / sniffing             | helmet headers (CSP, nosniff, frameguard, HSTS), API returns JSON only                                                                                                                                                 |
| Cross-origin abuse                        | CORS allow-list from env; empty = none                                                                                                                                                                                 |
| Information leaks                         | unknown errors become a generic 500; stack traces only in server logs; query strings are not logged                                                                                                                    |
| Log injection                             | client `X-Request-Id` accepted only if it matches `^[A-Za-z0-9-]{8,64}$`                                                                                                                                               |
| WebSocket abuse                           | JWT checked at connection (token never in the URL), payloads validated, same visibility rules as HTTP                                                                                                                  |
| Blocking the event loop                   | bcrypt, sharp, fetch and file I/O are all async; no synchronous heavy work in handlers                                                                                                                                 |

Known limits (deliberate, see `docs/DEFENSE.md`): rate-limit counters are per process; no migration tool (the schema is
created with `IF NOT EXISTS`, which cannot alter existing tables); poster files on disk are not deleted when their event
is deleted; no CSRF protection needed because tokens are sent in headers (not cookies).

## Troubleshooting

| Message when starting                                | Meaning and fix                                                                                                        |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL is required and must look like ...`    | `.env` is missing or has no `DATABASE_URL` line. Run `cp .env.example .env` (PowerShell/cmd: `copy .env.example .env`) |
| `database "..." does not exist`                      | create it in pgAdmin; the name must match the end of `DATABASE_URL`                                                    |
| `password authentication failed for user "postgres"` | wrong password in `DATABASE_URL`. Reset it in pgAdmin's Query Tool: `ALTER USER postgres WITH PASSWORD 'newpass';`     |
| `ECONNREFUSED 127.0.0.1:5432`                        | PostgreSQL is not running (start the _postgresql_ service) or uses another port                                        |
| 401 on every request                                 | the access token lasts 15 minutes; log in again                                                                        |
| 429                                                  | rate limit (5 auth attempts per minute); wait a minute                                                                 |

## Tests

`npm test` runs unit tests (policy, magic-byte detection, exception filter, env validation, AI failure modes) and
end-to-end tests that boot the full app against a real PostgreSQL test database (auth, RBAC, listing, concurrency,
upload, WebSocket, rate limits, persistence across restarts, database constraints). The test run **wipes** the tables of
`TEST_DATABASE_URL` (default `postgresql://postgres:postgres@localhost:5432/campus_test`) and refuses to run on any
database whose name does not end in `_test`. `.env` is not read by the tests. If your password is not `postgres`, set
`TEST_DATABASE_URL` first:

```bash
# Git Bash / macOS / Linux
export TEST_DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@localhost:5432/campus_test
# PowerShell
$env:TEST_DATABASE_URL="postgresql://postgres:YOUR_PASSWORD@localhost:5432/campus_test"

npm test
```
