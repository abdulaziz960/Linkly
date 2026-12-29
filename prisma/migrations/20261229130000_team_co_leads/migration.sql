-- A team can have more than one supervisor: the first stays in "lead", the others are listed here. Existing teams do not change.
ALTER TABLE teams ADD COLUMN IF NOT EXISTS co_leads TEXT NOT NULL DEFAULT '';
