CREATE TABLE IF NOT EXISTS brains (
  id TEXT PRIMARY KEY,
  account_id TEXT,
  author_name TEXT NOT NULL DEFAULT 'Anonymous',
  complexity TEXT NOT NULL DEFAULT 'O(n)',
  elo INTEGER NOT NULL DEFAULT 1200,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  matches_played INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_brains_elo ON brains(elo DESC, wins DESC, updated_at DESC);

ALTER TABLE matches ADD COLUMN blue_brain_id TEXT;
ALTER TABLE matches ADD COLUMN red_brain_id TEXT;
