-- 001_initial: accounts + private seizure diary.
-- Applied by `pnpm db:migrate` inside a transaction (see scripts/migrate-lib.mjs).
-- gen_random_uuid() is built into PostgreSQL 13+.

CREATE TABLE users (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  email            TEXT        NOT NULL UNIQUE,
  password_hash    TEXT        NOT NULL,
  session_version  INTEGER     NOT NULL DEFAULT 1,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Canonical form only: trimmed + lowercase, 3..254 chars, a single "@" with text on both sides.
  CONSTRAINT users_email_canonical CHECK (
    email = lower(btrim(email))
    AND char_length(email) BETWEEN 3 AND 254
    AND email ~ '^[^@[:space:]]+@[^@[:space:]]+$'
  )
);

CREATE TABLE seizures (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  occurred_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  request_id         UUID        NOT NULL,
  possible_trigger   TEXT        NULL,
  rescue_medication  TEXT        NULL,
  seizure_type       TEXT        NULL,
  notes              TEXT        NULL,
  CONSTRAINT seizures_user_request_unique UNIQUE (user_id, request_id),
  CONSTRAINT seizures_possible_trigger_len  CHECK (char_length(possible_trigger)  <= 200),
  CONSTRAINT seizures_rescue_medication_len CHECK (char_length(rescue_medication) <= 200),
  CONSTRAINT seizures_seizure_type_len      CHECK (char_length(seizure_type)      <= 100),
  CONSTRAINT seizures_notes_len             CHECK (char_length(notes)             <= 2000)
);

CREATE INDEX seizures_user_occurred_idx ON seizures (user_id, occurred_at DESC, id DESC);
