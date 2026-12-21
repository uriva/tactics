CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  blue_name TEXT NOT NULL DEFAULT 'CT Breach Squad',
  blue_script TEXT NOT NULL,
  red_name TEXT NOT NULL DEFAULT 'Base Insurgents',
  red_script TEXT NOT NULL,
  last_summary_json TEXT,
  messages_json TEXT NOT NULL DEFAULT '[]',
  agent_connected INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
