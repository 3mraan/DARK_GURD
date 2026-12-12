'use strict';

const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');

const dbPath = process.env.DATABASE_PATH || path.join(process.cwd(), 'data', 'dark_guard.sqlite');
const fs = require('node:fs');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA busy_timeout = 5000');

const migrations = [
  `CREATE TABLE IF NOT EXISTS guild_config (
    guild_id TEXT NOT NULL,
    section TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, section, key)
  )`,
  `CREATE TABLE IF NOT EXISTS trusted_entities (
    guild_id TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    added_by TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, entity_type, entity_id)
  )`,
  `CREATE TABLE IF NOT EXISTS warnings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    moderator_id TEXT,
    reason TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS xp_users (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    xp INTEGER NOT NULL DEFAULT 0,
    level INTEGER NOT NULL DEFAULT 0,
    last_xp_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS xp_rewards (
    guild_id TEXT NOT NULL,
    level INTEGER NOT NULL,
    role_id TEXT NOT NULL,
    PRIMARY KEY (guild_id, level)
  )`,
  `CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    channel_id TEXT,
    owner_id TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'عام',
    claimer_id TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    created_at INTEGER NOT NULL,
    closed_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS giveaways (
    message_id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    host_id TEXT NOT NULL,
    prize TEXT NOT NULL,
    winner_count INTEGER NOT NULL,
    required_role_id TEXT,
    ends_at INTEGER NOT NULL,
    ended INTEGER NOT NULL DEFAULT 0,
    participants TEXT NOT NULL DEFAULT '[]',
    winners TEXT NOT NULL DEFAULT '[]'
  )`,
  `CREATE TABLE IF NOT EXISTS custom_commands (
    guild_id TEXT NOT NULL,
    name TEXT NOT NULL,
    response TEXT NOT NULL,
    permission TEXT NOT NULL DEFAULT 'manage_guild',
    created_by TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, name)
  )`,
  `CREATE TABLE IF NOT EXISTS security_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    action TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS processed_audit_entries (
    guild_id TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    processed_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, entry_id)
  )`,
  `CREATE TABLE IF NOT EXISTS lockdown_snapshots (
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    overwrites TEXT NOT NULL,
    locked_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, channel_id)
  )`
];

for (const sql of migrations) db.exec(sql);
db.exec('CREATE INDEX IF NOT EXISTS idx_warnings_user ON warnings (guild_id, user_id)');
db.exec('CREATE INDEX IF NOT EXISTS idx_tickets_channel ON tickets (guild_id, channel_id)');
// إدخالات التدقيق الأقدم من يوم لا يمكن أن تتطابق مجددًا.
db.prepare('DELETE FROM processed_audit_entries WHERE processed_at < ?').run(Date.now() - 86400000);

function getConfig(guildId, section, key, fallback = null) {
  const row = db.prepare('SELECT value FROM guild_config WHERE guild_id=? AND section=? AND key=?').get(guildId, section, key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return row.value; }
}

function setConfig(guildId, section, key, value) {
  db.prepare(`INSERT INTO guild_config (guild_id,section,key,value,updated_at)
    VALUES (@guild_id,@section,@key,@value,@updated_at)
    ON CONFLICT(guild_id,section,key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`)
    .run({ guild_id: guildId, section, key, value: JSON.stringify(value), updated_at: Date.now() });
}

function isTrusted(guild, userId) {
  if (guild.ownerId === userId) return true;
  const trustedUser = db.prepare('SELECT 1 FROM trusted_entities WHERE guild_id=? AND entity_type=? AND entity_id=?').get(guild.id, 'user', userId);
  if (trustedUser) return true;
  const member = guild.members.cache.get(userId);
  if (!member) return false;
  return db.prepare('SELECT entity_id FROM trusted_entities WHERE guild_id=? AND entity_type=?').all(guild.id, 'role')
    .some(row => member.roles.cache.has(row.entity_id));
}

function addWarning(guildId, userId, moderatorId, reason) {
  return db.prepare('INSERT INTO warnings (guild_id,user_id,moderator_id,reason,created_at) VALUES (?,?,?,?,?)')
    .run(guildId, userId, moderatorId, reason, Date.now()).lastInsertRowid;
}

function getWarnings(guildId, userId) {
  return db.prepare('SELECT * FROM warnings WHERE guild_id=? AND user_id=? ORDER BY created_at DESC').all(guildId, userId);
}

function clearWarnings(guildId, userId) {
  return db.prepare('DELETE FROM warnings WHERE guild_id=? AND user_id=?').run(guildId, userId).changes;
}

module.exports = { db, dbPath, getConfig, setConfig, isTrusted, addWarning, getWarnings, clearWarnings };