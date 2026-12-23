-- 《浮山 · Solitary Mountain》Cloudflare D1 边缘数据库 Schema
CREATE TABLE IF NOT EXISTS planets (
  planet_id TEXT PRIMARY KEY,
  seed INTEGER NOT NULL,
  owner_hash TEXT UNIQUE,
  kind TEXT NOT NULL DEFAULT 'user',
  exiled INTEGER NOT NULL DEFAULT 0,
  exiled_at INTEGER NOT NULL DEFAULT 0,
  last_seen_at INTEGER NOT NULL DEFAULT 0,
  encrypted_snapshot TEXT NOT NULL DEFAULT '',
  need TEXT NOT NULL DEFAULT '',
  relics_json TEXT NOT NULL DEFAULT '[]',
  unclaimed_count INTEGER NOT NULL DEFAULT 0,
  last_irregular_spawn_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_planets_exiled ON planets(exiled, unclaimed_count);
CREATE INDEX IF NOT EXISTS idx_planets_kind ON planets(kind);
CREATE INDEX IF NOT EXISTS idx_planets_active ON planets(exiled, kind, last_seen_at);

CREATE TABLE IF NOT EXISTS lanterns (
  id TEXT PRIMARY KEY,
  from_planet_id TEXT NOT NULL,
  text_enc TEXT NOT NULL,
  is_bot INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lanterns_bot_time ON lanterns(is_bot, created_at DESC);

CREATE TABLE IF NOT EXISTS visitors (
  seed TEXT NOT NULL,
  from_planet_id TEXT NOT NULL,
  material TEXT DEFAULT 'frost',
  at INTEGER NOT NULL,
  PRIMARY KEY (seed, from_planet_id)
);
CREATE INDEX IF NOT EXISTS idx_visitors_seed_at ON visitors(seed, at DESC);

CREATE TABLE IF NOT EXISTS twin_pulses (
  id TEXT PRIMARY KEY,
  twin_seed TEXT NOT NULL,
  from_planet_id TEXT NOT NULL,
  type TEXT NOT NULL,
  note TEXT DEFAULT '',
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_twin_seed_at ON twin_pulses(twin_seed, at DESC);

CREATE TABLE IF NOT EXISTS inbox (
  id TEXT PRIMARY KEY,
  to_planet_id TEXT NOT NULL,
  type TEXT NOT NULL,
  from_planet_id TEXT NOT NULL,
  lantern_id TEXT NOT NULL DEFAULT '',
  preview TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_inbox_to_at ON inbox(to_planet_id, at DESC);

CREATE TABLE IF NOT EXISTS analytics_daily (
  day TEXT NOT NULL,
  site TEXT NOT NULL,
  event TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, site, event)
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Phase 1: 服务端权威世界蓝图与 OpLog 持久化表
CREATE TABLE IF NOT EXISTS world_blueprints (
  planet_id TEXT PRIMARY KEY,
  seed INTEGER NOT NULL DEFAULT 0,
  biome_id TEXT NOT NULL DEFAULT 'mountain',
  version INTEGER NOT NULL DEFAULT 1,
  blueprint_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_world_blueprints_seed ON world_blueprints(seed);
CREATE INDEX IF NOT EXISTS idx_world_blueprints_biome ON world_blueprints(biome_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS world_oplog (
  id TEXT PRIMARY KEY,
  planet_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  ops_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_world_oplog_planet_ver ON world_oplog(planet_id, version DESC);

-- Stage B / Milestone 1: 六边形云海退散式无限扩展山地区区块表（未解锁区块占 0 存储）
CREATE TABLE IF NOT EXISTS world_chunks (
  planet_id TEXT NOT NULL,
  q INTEGER NOT NULL,
  r INTEGER NOT NULL,
  archetype_id TEXT NOT NULL,
  rot_step INTEGER NOT NULL DEFAULT 0,
  biome_band TEXT NOT NULL DEFAULT 'mist_peak',
  poi_id TEXT DEFAULT NULL,
  bridge_mask INTEGER NOT NULL DEFAULT 0,
  delta_blob TEXT NOT NULL DEFAULT '',
  unlocked_at INTEGER NOT NULL,
  PRIMARY KEY (planet_id, q, r)
);
CREATE INDEX IF NOT EXISTS idx_world_chunks_planet ON world_chunks(planet_id, unlocked_at DESC);
