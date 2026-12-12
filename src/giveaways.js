'use strict';
const { db } = require('./database');
const { selectWinners } = require('./security-utils');

const inFlight = new Set();

// المشاركون الذين ما زالوا في الخادم ويملكون الرتبة المطلوبة.
async function eligibleParticipants(guild, row) {
  const eligible = [];
  for (const id of JSON.parse(row.participants || '[]')) {
    const member = await guild.members.fetch(id).catch(() => null);
    if (member && (!row.required_role_id || member.roles.cache.has(row.required_role_id))) eligible.push(id);
  }
  return eligible;
}

async function endGiveaway(client, row) {
  if (inFlight.has(row.message_id)) return;
  inFlight.add(row.message_id);
  const finish = winners => db.prepare('UPDATE giveaways SET ended=1,winners=? WHERE message_id=?')
    .run(JSON.stringify(winners), row.message_id);
  try {
    const current = db.prepare('SELECT * FROM giveaways WHERE message_id=? AND ended=0').get(row.message_id);
    if (!current) return;
    const channel = await client.channels.fetch(current.channel_id);
    const message = await channel.messages.fetch(current.message_id);
    const winners = selectWinners(await eligibleParticipants(channel.guild, current), current.winner_count, []);
    finish(winners);
    const names = winners.length ? winners.map(id => `<@${id}>`).join('، ') : 'لا يوجد مشاركون مؤهلون';
    await message.reply(`🏆 انتهت المسابقة! الجائزة: ${current.prize}\nالفائزون: ${names}`);
    await message.edit({ components: [] });
  } catch (error) {
    // رسالة أو قناة محذوفة: لا داعي لإعادة المحاولة.
    if (error?.code === 10008 || error?.code === 10003) finish([]);
    else console.error('تعذر إنهاء المسابقة:', error.message);
  } finally {
    inFlight.delete(row.message_id);
  }
}

async function endDueGiveaways(client, now = Date.now()) {
  for (const row of db.prepare('SELECT * FROM giveaways WHERE ended=0 AND ends_at<=?').all(now)) await endGiveaway(client, row);
}

module.exports = { eligibleParticipants, endGiveaway, endDueGiveaways };
