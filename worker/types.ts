export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
}

export interface RoomRow {
  id: string;
  token: string;
  blue_name: string;
  blue_script: string;
  red_name: string;
  red_script: string;
  last_summary_json: string | null;
  messages_json: string;
  agent_connected: number;
  updated_at: number;
  created_at: number;
}

export interface AccountRow {
  id: string;
  email: string;
  display_name: string;
  created_at: number;
}

export interface FleetRow {
  id: string;
  share_code: string;
  account_id: string | null;
  author_name: string;
  name: string;
  script: string;
  complexity: string;
  elo: number;
  wins: number;
  losses: number;
  is_public: number;
  created_at: number;
  updated_at: number;
}
