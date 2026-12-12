'use strict';
const { PermissionFlagsBits } = require('discord.js');
const { db, getConfig, isTrusted, addWarning } = require('./database');
const { getSystemSetting, toNumber } = require('./config-utils');
const { getContentViolation } = require('./content-filter');
const { escalate } = require('./moderation');

const spamBuckets = new Map();
const duplicateBuckets = new Map();
let lastSweep = 0;

function isSecurityExempt(message) {
  return isTrusted(message.guild, message.author.id) || message.member.permissions.has(PermissionFlagsBits.Administrator);
}

function securitySettings(guildId) {
  const stored = getConfig(guildId, 'security', 'settings', {});
  return stored && typeof stored === 'object' ? stored : {};
}

function push(map, key, now, windowMs) {
  const list = (map.get(key) || []).filter(time => now - time < windowMs);
  list.push(now);
  map.set(key, list);
  return list.length;
}

function sweep(now) {
  if (now - lastSweep < 60000) return;
  lastSweep = now;
  for (const map of [spamBuckets, duplicateBuckets]) {
    for (const [key, list] of map) if (!list.length || now - list[list.length - 1] > 600000) map.delete(key);
  }
}

function findViolation(message, settings, now = Date.now()) {
  sweep(now);
  const key = `${message.guild.id}:${message.author.id}`;
  const recent = push(spamBuckets, key, now, toNumber(settings.spam_window_ms, 5000, 1000, 600000));
  if (settings.anti_spam !== false && recent > toNumber(settings.spam_threshold, 5, 1, 100)) return 'إرسال رسائل متكرر';
  const mentions = [...message.mentions.users.values()].filter(user => !user.bot).length
    + (message.mentions.roles?.size || 0) + (/@(everyone|here)/.test(message.content) ? 100 : 0);
  if (settings.anti_mass_mentions !== false && mentions > toNumber(settings.mention_threshold, 5, 1, 99)) return 'إشارات جماعية غير معتادة';
  const content = getContentViolation(message.content, settings);
  if (content) return content;
  // الرسائل بلا نص (مرفقات أو ملصقات) لا تعد تكرارًا.
  if (settings.anti_duplicate !== false && message.content.trim()) {
    const count = push(duplicateBuckets, `${key}:${message.content}`, now, toNumber(settings.duplicate_window_ms, 60000, 1000, 600000));
    if (count > toNumber(settings.duplicate_threshold, 2, 1, 100)) return 'تكرار الرسائل';
  }
  return null;
}

async function punishMessageViolation(message, reason, settings) {
  const action = settings.punishment || 'timeout';
  const member = message.member;
  addWarning(message.guild.id, message.author.id, message.client.user.id, reason);
  try {
    await message.delete().catch(() => {});
    if (action === 'ban') { if (member.bannable) await member.ban({ reason: `حماية DARK GUARD: ${reason}` }); }
    else if (action === 'kick') { if (member.kickable) await member.kick(`حماية DARK GUARD: ${reason}`); }
    else if (action === 'timeout') {
      if (member.moderatable) await member.timeout(toNumber(settings.timeout_minutes, 10, 1, 40320) * 60000, `حماية DARK GUARD: ${reason}`);
    } else if (action === 'warn') {
      const { count } = db.prepare('SELECT COUNT(*) count FROM warnings WHERE guild_id=? AND user_id=?').get(message.guild.id, message.author.id);
      await escalate(member, count);
    }
    await message.author.send(`تم تطبيق إجراء حماية في **${message.guild.name}** بسبب: ${reason}.`).catch(() => {});
  } catch (error) {
    console.error('تعذر تطبيق عقوبة الحماية:', error.message);
  }
}

const securityEnabled = guildId => Boolean(getSystemSetting(guildId, 'security', 'enabled', true));

module.exports = { isSecurityExempt, securitySettings, securityEnabled, findViolation, punishMessageViolation };
