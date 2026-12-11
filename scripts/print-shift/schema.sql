-- Per-size print move for exact-picture designs (inches, +right / +down).
-- Apply BEFORE deploying code that selects these columns. Nullable: existing sizes unchanged.
ALTER TABLE formats ADD COLUMN IF NOT EXISTS print_shift_x real;
ALTER TABLE formats ADD COLUMN IF NOT EXISTS print_shift_y real;
