'use strict';

function isAuditEntryUsable(entry, options = {}) {
  const {
    now = Date.now(),
    targetId,
    botId,
    processedIds = new Set(),
    maxAgeMs = 20000,
    channelId,
    actionType,
    clockSkewMs = 0
  } = options;
  if (!entry || !entry.id || !entry.executor || entry.executor.id === botId) return false;
  if (!Number.isFinite(entry.createdTimestamp) || entry.createdTimestamp - now > clockSkewMs || now - entry.createdTimestamp > maxAgeMs) return false;
  if (actionType !== undefined && entry.action !== undefined && entry.action !== actionType) return false;
  if (targetId !== undefined && targetId !== null && entry.targetId !== targetId) return false;
  if (channelId !== undefined && channelId !== null) {
    const channelChange = entry.changes?.find(change => change.key === 'channel_id');
    const auditChannelId = entry.extra?.channel?.id
      || entry.extra?.channelId
      || entry.target?.channelId
      || channelChange?.new
      || channelChange?.old
      || channelChange?.newValue
      || channelChange?.new_value
      || channelChange?.oldValue
      || channelChange?.old_value;
    if (auditChannelId !== channelId) return false;
  }
  if (processedIds.has(entry.id)) return false;
  return true;
}

function findMatchingAuditEntry(entries, options) {
  for (const entry of entries.values ? entries.values() : entries) {
    if (isAuditEntryUsable(entry, options)) return entry;
  }
  return null;
}

module.exports = { isAuditEntryUsable, findMatchingAuditEntry };
