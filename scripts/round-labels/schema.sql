-- Round label sizes (Dec 2026). Additive and safe for the running app:
-- the old code never names this column, so apply it BEFORE deploying the
-- code that reads it. Null means rectangle, so every existing size is unchanged.
ALTER TABLE formats ADD COLUMN IF NOT EXISTS shape text;
