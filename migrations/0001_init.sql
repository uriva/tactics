CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS fleets (
  id TEXT PRIMARY KEY,
  share_code TEXT NOT NULL UNIQUE,
  account_id TEXT,
  author_name TEXT NOT NULL DEFAULT 'Guest',
  name TEXT NOT NULL,
  script TEXT NOT NULL,
  complexity TEXT NOT NULL DEFAULT 'O(n)',
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  is_public INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_fleets_account ON fleets(account_id);
CREATE INDEX IF NOT EXISTS idx_fleets_public ON fleets(is_public, wins DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  blue_fleet_id TEXT,
  red_fleet_id TEXT,
  opponent_type TEXT NOT NULL,
  winner TEXT NOT NULL,
  duration_sec REAL NOT NULL,
  summary_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
