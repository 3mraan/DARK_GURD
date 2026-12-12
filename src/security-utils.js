'use strict';
const { randomInt } = require('node:crypto');
const { isAuditEntryUsable } = require('./audit-utils');

function countRecent(events, now, windowMs) {
  return events.filter(timestamp => now - timestamp < windowMs).length;
}

function detectsThreshold(events, now, windowMs, threshold) {
  return countRecent(events, now, windowMs) > threshold;
}

function calculateLevel(xp) {
  return Math.floor(0.1 * Math.sqrt(Math.max(0, Number(xp) || 0)));
}

function getEscalation(warningCount, thresholds) {
  return (thresholds || [])
    .filter(rule => Number(rule.count) <= warningCount)
    .sort((a, b) => Number(b.count) - Number(a.count))[0] || null;
}

function selectWinners(participants, winnerCount, excludedIds = []) {
  const unique = [...new Set(participants.map(String))];
  const excluded = new Set(excludedIds.map(String));
  const pool = unique.filter(id => !excluded.has(id));
  const winners = [];
  const limit = Math.max(0, Math.min(Number(winnerCount) || 0, pool.length));
  while (winners.length < limit) {
    const index = randomInt(pool.length);
    winners.push(pool.splice(index, 1)[0]);
  }
  return winners;
}

function canUseTicketStaff(member, guild, staffRoleId) {
  if (!member) return false;
  if (member.permissions?.has?.('32') || member.permissions?.has?.('8')) return true;
  if (member.id === guild?.ownerId) return true;
  return Boolean(staffRoleId && member.roles?.cache?.has(staffRoleId));
}

class VoiceTimeoutTracker {
  constructor(timeoutMs = 900000) {
    this.timeoutMs = timeoutMs;
    this.timers = new Map();
  }

  key(guildId, userId) {
    return `${guildId}:${userId}`;
  }

  cancel(guildId, userId) {
    const key = this.key(guildId, userId);
    if (this.timers.has(key)) clearTimeout(this.timers.get(key));
    this.timers.delete(key);
  }

  reset(guildId, userId, callback, timeoutMs = this.timeoutMs) {
    this.cancel(guildId, userId);
    const timer = setTimeout(callback, timeoutMs);
    this.timers.set(this.key(guildId, userId), timer);
  }

  has(guildId, userId) {
    return this.timers.has(this.key(guildId, userId));
  }
}

module.exports = {
  countRecent,
  detectsThreshold,
  calculateLevel,
  getEscalation,
  selectWinners,
  canUseTicketStaff,
  isAuditEntryUsable,
  VoiceTimeoutTracker,
  isAuditEntryUsable: (entry, now, targetId, botId, processedIds = new Set(), maxAgeMs = 20000) =>
    isAuditEntryUsable(entry, { now, targetId, botId, processedIds, maxAgeMs })
};
