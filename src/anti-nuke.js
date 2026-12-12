'use strict';
const { AuditLogEvent, OverwriteType } = require('discord.js');
const { isTrusted, db } = require('./database');
const { findMatchingAuditEntry } = require('./audit-utils');
const { getSystemSetting, toNumber } = require('./config-utils');
const { dangerousBits, isDangerousRole } = require('./permissions');
const { emergencyLockdown } = require('./lockdown');

const actionWindows = new Map();
// سجل التدقيق قد يتأخر عن الحدث، لذلك تعاد المحاولة.
const options = { retryDelaysMs: [750, 1500] };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const setting = (guildId, key, fallback) => getSystemSetting(guildId, 'antinuke', key, fallback);
const isEnabled = guildId => Boolean(setting(guildId, 'enabled', true));

function claimEntry(guildId, entryId) {
  return db.prepare('INSERT OR IGNORE INTO processed_audit_entries (guild_id,entry_id,processed_at) VALUES (?,?,?)')
    .run(guildId, entryId, Date.now()).changes > 0;
}

// يبحث عن أحدث إدخال مطابق ويحجزه حتى لا يُستخدم مرتين.
async function claimAuditEntry(guild, actionTypes, criteria = {}, match = () => true) {
  const delays = [0, ...options.retryDelaysMs];
  for (const delay of delays) {
    if (delay) await sleep(delay);
    const candidates = [];
    for (const actionType of actionTypes) {
      try {
        const logs = await guild.fetchAuditLogs({ type: actionType, limit: 10 });
        const processed = new Set([...logs.entries.values()]
          .filter(entry => db.prepare('SELECT 1 FROM processed_audit_entries WHERE guild_id=? AND entry_id=?').get(guild.id, entry.id))
          .map(entry => entry.id));
        const entry = findMatchingAuditEntry([...logs.entries.values()].filter(match), {
          ...criteria, actionType, now: Date.now(), botId: guild.client.user.id, processedIds: processed,
          maxAgeMs: 20000, clockSkewMs: 5000
        });
        if (entry) candidates.push(entry);
      } catch (error) {
        console.error('تعذر قراءة سجل التدقيق للحماية:', error.message);
        return null;
      }
    }
    candidates.sort((a, b) => b.createdTimestamp - a.createdTimestamp);
    for (const entry of candidates) if (claimEntry(guild.id, entry.id)) return entry;
  }
  return null;
}

async function isExempt(guild, userId) {
  // تحميل العضو أولًا حتى تُحتسب الرتب الموثوقة.
  await guild.members.fetch(userId).catch(() => null);
  return isTrusted(guild, userId);
}

function record(guildId, userId, key, windowMs, now) {
  const mapKey = `${guildId}:${userId}:${key}`;
  const actions = (actionWindows.get(mapKey) || []).filter(time => now - time < windowMs);
  actions.push(now);
  actionWindows.set(mapKey, actions);
  return actions.length;
}

async function containExecutor(guild, userId, reason) {
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return 'executor_unavailable';
  const results = [];
  // اختياري: سحب الرتب الخطرة، لأن دسكورد يمنع إيقاف أصحاب صلاحية المدير.
  if (setting(guild.id, 'strip_roles', false)) {
    const ids = [...member.roles.cache.values()]
      .filter(role => role.id !== guild.id && !role.managed && role.editable && isDangerousRole(role))
      .map(role => role.id);
    if (ids.length) {
      try { await member.roles.remove(ids, reason); results.push(`removed_roles:${ids.join(',')}`); }
      catch (error) { console.error('تعذر سحب الرتب:', error.message); }
    }
  }
  if (member.moderatable) {
    try {
      await member.timeout(toNumber(setting(guild.id, 'timeout_ms'), 3600000, 1000, 2419200000), reason);
      results.push('timeout');
    } catch (error) { console.error('تعذر إيقاف المنفذ:', error.message); }
  }
  return results.join(' ') || 'not_contained';
}

async function applyThreshold(guild, entry, description) {
  if (!entry) return false;
  const executorId = entry.executor.id;
  if (await isExempt(guild, executorId)) return false;
  const threshold = toNumber(setting(guild.id, 'threshold'), 3, 1, 100);
  const totalThreshold = toNumber(setting(guild.id, 'total_threshold'), threshold * 2, 1, 500);
  const windowMs = toNumber(setting(guild.id, 'window_ms'), 10000, 1000, 600000);
  const now = Date.now();
  const sameKind = record(guild.id, executorId, description, windowMs, now);
  const total = record(guild.id, executorId, '*', windowMs, now);
  if (sameKind < threshold && total < totalThreshold) return false;
  for (const key of actionWindows.keys()) if (key.startsWith(`${guild.id}:${executorId}:`)) actionWindows.delete(key);

  const outcome = await containExecutor(guild, executorId, 'حماية Anti-Nuke');
  db.prepare('INSERT INTO security_actions (guild_id,user_id,kind,action,created_at) VALUES (?,?,?,?,?)')
    .run(guild.id, executorId, 'anti_nuke', outcome, now);
  let lockText = '';
  if (setting(guild.id, 'lockdown', true)) {
    const result = await emergencyLockdown(guild);
    lockText = `\nقفل الطوارئ: ${result.locked} قناة، وتعذر قفل ${result.failed}. للاستعادة استخدم /restorelockdown.`;
  }
  const containText = outcome === 'not_contained' || outcome === 'executor_unavailable'
    ? '⚠️ تعذر تقييد المنفذ (رتبته أعلى من البوت أو لديه صلاحية المدير). تدخّل يدويًا.'
    : 'تم تقييد المنفذ.';
  const owner = await guild.fetchOwner().catch(() => null);
  await owner?.send(`🚨 كشف DARK GUARD نشاطًا مشبوهًا في **${guild.name}**: ${description} بواسطة <@${executorId}>.\n${containText}${lockText}`).catch(() => {});
  return true;
}

async function detect(guild, actionType, targetId, description) {
  if (!isEnabled(guild.id)) return false;
  const entry = await claimAuditEntry(guild, [actionType], { targetId });
  return applyThreshold(guild, entry, description);
}

async function detectWebhookChange(guild, channelId) {
  if (!isEnabled(guild.id)) return false;
  const entry = await claimAuditEntry(guild,
    [AuditLogEvent.WebhookCreate, AuditLogEvent.WebhookUpdate, AuditLogEvent.WebhookDelete], { channelId });
  return applyThreshold(guild, entry, 'تغيير Webhook');
}

const overwriteMap = channel => new Map([...(channel.permissionOverwrites?.cache?.values() ?? [])].map(item => [item.id, item]));
const bits = field => BigInt(field?.bitfield ?? 0n);

function diffOverwrites(oldChannel, newChannel) {
  const before = overwriteMap(oldChannel);
  const after = overwriteMap(newChannel);
  const changes = [];
  for (const [id, item] of after) {
    const previous = before.get(id);
    if (!previous) changes.push({ action: AuditLogEvent.ChannelOverwriteCreate, id, type: item.type, after: item });
    else if (bits(previous.allow) !== bits(item.allow) || bits(previous.deny) !== bits(item.deny)) {
      changes.push({ action: AuditLogEvent.ChannelOverwriteUpdate, id, type: item.type, before: previous, after: item });
    }
  }
  for (const [id, item] of before) {
    if (!after.has(id)) changes.push({ action: AuditLogEvent.ChannelOverwriteDelete, id, type: item.type, before: item });
  }
  return changes;
}

// يتحقق من هدف الصلاحية ونوعه وقيمها متى توفرت في الإدخال.
function overwriteEntryMatches(entry, change) {
  const logged = key => entry.changes?.find(item => item.key === key);
  const idChange = logged('id');
  const targetId = entry.extra?.id ?? idChange?.new ?? idChange?.old;
  if (targetId !== undefined && targetId !== change.id) return false;
  const typeChange = logged('type');
  let type = typeChange?.new ?? typeChange?.old ?? entry.extra?.type;
  if (type === undefined && entry.extra?.user) type = OverwriteType.Member;
  if (type !== undefined && change.type !== undefined && Number(type) !== Number(change.type)) return false;
  for (const field of ['allow', 'deny']) {
    const value = logged(field);
    if (value?.new !== undefined && change.after && BigInt(value.new) !== bits(change.after[field])) return false;
    if (value?.old !== undefined && change.before && BigInt(value.old) !== bits(change.before[field])) return false;
  }
  return true;
}

async function detectOverwriteChanges(oldChannel, newChannel) {
  const guild = newChannel.guild;
  if (!guild || !isEnabled(guild.id)) return;
  // المطالبة بكل الإدخالات قبل أي رد فعل حتى لا يختلط بها قفل الطوارئ.
  for (const change of diffOverwrites(oldChannel, newChannel)) {
    const entry = await claimAuditEntry(guild, [change.action], { targetId: newChannel.id },
      candidate => overwriteEntryMatches(candidate, change));
    await applyThreshold(guild, entry, 'تعديل صلاحيات قناة');
  }
}

async function handleRoleUpdate(oldRole, newRole) {
  const guild = newRole.guild;
  if (!guild || !isEnabled(guild.id) || oldRole.permissions.bitfield === newRole.permissions.bitfield) return;
  const entry = await claimAuditEntry(guild, [AuditLogEvent.RoleUpdate], { targetId: newRole.id });
  if (!entry) return;
  const added = newRole.permissions.bitfield & ~oldRole.permissions.bitfield & dangerousBits();
  if (added && setting(guild.id, 'revert_dangerous_permissions', false) && newRole.editable && !await isExempt(guild, entry.executor.id)) {
    await newRole.setPermissions(oldRole.permissions, 'إلغاء منح صلاحيات خطرة من منفذ غير موثوق')
      .catch(error => console.error('تعذر التراجع عن الصلاحيات:', error.message));
  }
  await applyThreshold(guild, entry, 'تعديل صلاحيات رتبة');
}

async function handleBotAdd(member) {
  const guild = member.guild;
  if (!member.user.bot || member.id === guild.client.user.id) return;
  if (!isEnabled(guild.id) || !setting(guild.id, 'unauthorized_bot_add', true)) return;
  const entry = await claimAuditEntry(guild, [AuditLogEvent.BotAdd], { targetId: member.id });
  if (!entry || await isExempt(guild, entry.executor.id)) return;
  if (member.kickable) await member.kick('بوت غير مخول تمت إضافته').catch(error => console.error('تعذر طرد البوت:', error.message));
  const outcome = await containExecutor(guild, entry.executor.id, 'إضافة بوت غير مخول');
  db.prepare('INSERT INTO security_actions (guild_id,user_id,kind,action,created_at) VALUES (?,?,?,?,?)')
    .run(guild.id, entry.executor.id, 'bot_add', outcome, Date.now());
}

module.exports = {
  options, actionWindows, claimAuditEntry, applyThreshold, detect, detectWebhookChange,
  diffOverwrites, overwriteEntryMatches, detectOverwriteChanges, handleRoleUpdate, handleBotAdd
};
