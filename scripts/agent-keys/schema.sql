-- Agent access keys (additive, idempotent). Apply once, by hand, like
-- scripts/kiosk/schema.sql; the app never creates tables at request time and
-- shows "not set up yet" until this exists.
-- Only a SHA-256 of each key is stored, with its first characters to tell
-- keys apart. A key acts for the account that made it, read-only except for
-- making runs (see src/lib/agentKeys.server.ts).
CREATE TABLE IF NOT EXISTS office_agent_keys (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES office_users(id) ON DELETE CASCADE,
  name text NOT NULL,
  key_prefix text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS office_agent_keys_user ON office_agent_keys(user_id);
