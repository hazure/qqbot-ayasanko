import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const groups = sqliteTable("groups", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  packKey: text("pack_key").notNull().default("custom"), // legacy: preset packs removed, new stories are user-designed
  title: text("title").notNull(),
  subtitle: text("subtitle").notNull().default(""),
  // null = follow the active custom API profile (or built-in model if none);
  // -1 = always built-in model; >0 = that api_profiles row
  apiProfileId: integer("api_profile_id"),
  kind: text("kind", { enum: ["group", "solo"] }).notNull().default("group"),
  sourceGroupId: integer("source_group_id"),
  soloName: text("solo_name"),
  carriedContext: text("carried_context").notNull().default(""),
  // settings (director-level, hidden from the simple UI by default)
  strategy: text("strategy", { enum: ["natural", "manual", "list", "pooled"] })
    .notNull()
    .default("natural"),
  multiReply: integer("multi_reply").notNull().default(0),
  cardMode: text("card_mode", { enum: ["swap", "join"] }).notNull().default("swap"),
  allowSelf: integer("allow_self").notNull().default(0),
  includeNames: integer("include_names").notNull().default(0),
  scenarioOverride: text("scenario_override").notNull().default(""),
  autoSummaryAt: integer("auto_summary_at").notNull().default(24),
  listPointer: integer("list_pointer").notNull().default(0),
  poolSpoken: text("pool_spoken").notNull().default("[]"),
  globalRegex: text("global_regex").notNull().default("[]"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  lastActiveAt: integer("last_active_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const characters = sqliteTable("characters", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  groupId: integer("group_id").notNull(),
  name: text("name").notNull(),
  tagline: text("tagline").notNull().default(""),
  color: text("color").notNull().default("#e8a33d"),
  description: text("description").notNull().default(""),
  personality: text("personality").notNull().default(""),
  scenario: text("scenario").notNull().default(""),
  example: text("example").notNull().default(""),
  talkativeness: integer("talkativeness").notNull().default(50),
  muted: integer("muted").notNull().default(0),
  enabled: integer("enabled").notNull().default(1),
  status: text("status").notNull().default("[]"), // [{label,value}]
  scopedRegex: text("scoped_regex").notNull().default("[]"), // [{pattern,replacement,statusLabel,enabled}]
  sortOrder: integer("sort_order").notNull().default(0),
});

export const messages = sqliteTable("messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  groupId: integer("group_id").notNull(),
  role: text("role", { enum: ["user", "character", "scene", "system"] }).notNull(),
  characterId: integer("character_id"),
  speakerName: text("speaker_name").notNull().default(""),
  content: text("content").notNull(),
  batchId: text("batch_id").notNull().default(""),
  hidden: integer("hidden").notNull().default(0), // compressed into a memory shard
  trace: text("trace").notNull().default(""), // JSON scheduling trace for character replies
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const loreEntries = sqliteTable("lore_entries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  groupId: integer("group_id").notNull(),
  source: text("source", { enum: ["chat", "character"] }).notNull().default("chat"),
  characterId: integer("character_id"),
  title: text("title").notNull().default(""),
  keywords: text("keywords").notNull().default(""), // comma separated
  content: text("content").notNull().default(""),
  insertionOrder: integer("insertion_order").notNull().default(100),
  enabled: integer("enabled").notNull().default(1),
});

export const summaries = sqliteTable("summaries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  groupId: integer("group_id").notNull(),
  content: text("content").notNull(), // JSON structured memory shard
  coveredCount: integer("covered_count").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const apiProfiles = sqliteTable("api_profiles", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  baseUrl: text("base_url").notNull(),
  apiKey: text("api_key").notNull().default(""), // server-side only; never returned to the client in full
  model: text("model").notNull(),
  temperature: real("temperature").notNull().default(0.8),
  maxTokens: integer("max_tokens").notNull().default(800),
  isActive: integer("is_active").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});
