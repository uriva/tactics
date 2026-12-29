export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  RESEND_API_KEY?: string;
  AUTH_FROM_EMAIL?: string;
}

export interface AuthCodeRow {
  id: string;
  email: string;
  code_hash: string;
  attempts: number;
  expires_at: number;
  created_at: number;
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

export interface BrainRow {
  id: string;
  account_id: string | null;
  author_name: string;
  complexity: string;
  elo: number;
  wins: number;
  losses: number;
  draws: number;
  matches_played: number;
  created_at: number;
  updated_at: number;
}

export interface MatchRow {
  id: string;
  blue_fleet_id: string | null;
  red_fleet_id: string | null;
  blue_brain_id: string | null;
  red_brain_id: string | null;
  opponent_type: string;
  winner: string;
  duration_sec: number;
  summary_json: string;
  created_at: number;
}
