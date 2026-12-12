'use strict';
const { getConfig } = require('./database');
const { getSystemSetting } = require('./config-utils');

const LABELS = Object.freeze({ total: 'إجمالي الأعضاء', human: 'الأعضاء الحقيقيون', bots: 'البوتات' });
// دسكورد يسمح بتغيير اسم القناة مرتين كل عشر دقائق تقريبًا.
const INTERVAL_MS = 5 * 60000;
const state = new Map();
const loaded = new Set();

async function countMembers(guild) {
  if (!loaded.has(guild.id)) {
    try { await guild.members.fetch(); loaded.add(guild.id); } catch (error) { console.error('تعذر تحميل الأعضاء:', error.message); }
  }
  const bots = guild.members.cache.filter(member => member.user.bot).size;
  return { total: guild.memberCount, human: Math.max(0, guild.memberCount - bots), bots };
}

async function renameChannels(guild) {
  const ids = getConfig(guild.id, 'stats', 'channel_ids', {});
  if (!ids || !Object.keys(ids).length) return;
  const values = await countMembers(guild);
  for (const [key, channelId] of Object.entries(ids)) {
    const channel = await guild.channels.fetch(channelId).catch(() => null);
    if (!channel?.isVoiceBased?.() || !LABELS[key]) continue;
    const name = `${LABELS[key]}: ${values[key]}`;
    if (channel.name !== name) await channel.setName(name).catch(error => console.error('تعذر تحديث الإحصاءات:', error.message));
  }
}

async function updateStats(guild) {
  if (!getSystemSetting(guild.id, 'stats', 'enabled', true)) return;
  const entry = state.get(guild.id) || { last: 0, timer: null };
  state.set(guild.id, entry);
  const wait = entry.last + INTERVAL_MS - Date.now();
  if (wait > 0) {
    if (!entry.timer) {
      entry.timer = setTimeout(() => { entry.timer = null; updateStats(guild).catch(console.error); }, wait);
      entry.timer.unref?.();
    }
    return;
  }
  entry.last = Date.now();
  await renameChannels(guild);
}

module.exports = { LABELS, countMembers, updateStats };
