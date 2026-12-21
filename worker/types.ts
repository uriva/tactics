export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  GEMINI_API_KEY?: string;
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
  wins: number;
  losses: number;
  is_public: number;
  created_at: number;
  updated_at: number;
}
