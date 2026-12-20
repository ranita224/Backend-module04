/**
 * The database schema. It is applied at startup and is safe to run many times
 * (every statement is IF NOT EXISTS), so there is no separate migration step for this project.
 *
 * Rules that used to live only in TypeScript are now ALSO enforced by PostgreSQL itself:
 *  - users.email is UNIQUE                         -> no duplicate accounts, even under a race
 *  - registrations UNIQUE (event_id, user_id)      -> one seat per person per event
 *  - CHECK (seats_taken <= capacity)               -> the last seat can never be sold twice
 */
export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id                 uuid PRIMARY KEY,
  email              text        NOT NULL UNIQUE,
  full_name          text        NOT NULL,
  role               text        NOT NULL CHECK (role IN ('admin', 'organizer', 'student')),
  password_hash      text        NOT NULL,
  refresh_token_hash text,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS events (
  id           uuid PRIMARY KEY,
  title        text        NOT NULL,
  description  text        NOT NULL,
  category     text        NOT NULL
               CHECK (category IN ('technology', 'sports', 'arts', 'career', 'social', 'academic')),
  location     text        NOT NULL,
  starts_at    timestamptz NOT NULL,
  capacity     integer     NOT NULL CHECK (capacity > 0),
  seats_taken  integer     NOT NULL DEFAULT 0 CHECK (seats_taken >= 0),
  status       text        NOT NULL DEFAULT 'draft'
               CHECK (status IN ('draft', 'published', 'cancelled')),
  organizer_id uuid        NOT NULL REFERENCES users (id),
  has_poster   boolean     NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT seats_within_capacity CHECK (seats_taken <= capacity)
);

CREATE INDEX IF NOT EXISTS events_starts_at_idx ON events (starts_at);
CREATE INDEX IF NOT EXISTS events_organizer_idx ON events (organizer_id);

CREATE TABLE IF NOT EXISTS registrations (
  id         uuid PRIMARY KEY,
  event_id   uuid        NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  user_id    uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT registrations_one_per_person UNIQUE (event_id, user_id)
);

CREATE INDEX IF NOT EXISTS registrations_user_idx ON registrations (user_id);
`;
