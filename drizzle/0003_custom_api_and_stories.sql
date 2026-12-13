ALTER TABLE groups ADD COLUMN subtitle TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE groups ADD COLUMN api_profile_id INTEGER;
--> statement-breakpoint
CREATE TABLE api_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  api_key TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL,
  temperature REAL NOT NULL DEFAULT 0.8,
  max_tokens INTEGER NOT NULL DEFAULT 800,
  is_active INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
