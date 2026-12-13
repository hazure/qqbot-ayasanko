DROP TABLE entries;
--> statement-breakpoint
DROP TABLE entry_details;
--> statement-breakpoint
CREATE TABLE groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pack_key TEXT NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'group',
  source_group_id INTEGER,
  solo_name TEXT,
  carried_context TEXT NOT NULL DEFAULT '',
  strategy TEXT NOT NULL DEFAULT 'natural',
  multi_reply INTEGER NOT NULL DEFAULT 0,
  card_mode TEXT NOT NULL DEFAULT 'swap',
  allow_self INTEGER NOT NULL DEFAULT 0,
  include_names INTEGER NOT NULL DEFAULT 0,
  scenario_override TEXT NOT NULL DEFAULT '',
  auto_summary_at INTEGER NOT NULL DEFAULT 24,
  list_pointer INTEGER NOT NULL DEFAULT 0,
  pool_spoken TEXT NOT NULL DEFAULT '[]',
  global_regex TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  last_active_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE characters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  tagline TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#e8a33d',
  description TEXT NOT NULL DEFAULT '',
  personality TEXT NOT NULL DEFAULT '',
  scenario TEXT NOT NULL DEFAULT '',
  example TEXT NOT NULL DEFAULT '',
  talkativeness INTEGER NOT NULL DEFAULT 50,
  muted INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT '[]',
  scoped_regex TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  character_id INTEGER,
  speaker_name TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  batch_id TEXT NOT NULL DEFAULT '',
  hidden INTEGER NOT NULL DEFAULT 0,
  trace TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE lore_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'chat',
  character_id INTEGER,
  title TEXT NOT NULL DEFAULT '',
  keywords TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  insertion_order INTEGER NOT NULL DEFAULT 100,
  enabled INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE TABLE summaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id INTEGER NOT NULL,
  content TEXT NOT NULL,
  covered_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
