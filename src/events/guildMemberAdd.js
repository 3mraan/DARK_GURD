'use strict';
const { isTrusted } = require('../database');
const { getSystemSetting, toNumber } = require('../config-utils');
const { addSafeRole } = require('../permissions');
const { updateStats } = require('../stats');

const recentJoins = new Map();

// يعيد true إذا اتخذ إجراء حماية بحق العضو الجديد.
async function protectJoin(member) {
  const guildId = member.guild.id;
  const security = (key, fallback) => getSystemSetting(guildId, 'security', key, fallback);
  if (!security('enabled', true) || isTrusted(member.guild, member.id)) return false;
  const now = Date.now();
  let raid = false;
  if (security('anti_raid', true)) {
    const windowMs = toNumber(security('raid_window_ms'), 10000, 1000, 600000);
    const list = (recentJoins.get(guildId) || []).filter(time => now - time < windowMs);
    list.push(now);
    recentJoins.set(guildId, list);
    raid = list.length >= toNumber(security('raid_threshold'), 8, 2, 1000);
  }
  const ageMs = toNumber(security('suspicious_account_hours'), 24, 0, 8760) * 3600000;
  const suspicious = Boolean(security('anti_suspicious', true)) && member.user.createdTimestamp > now - ageMs;
  if (!raid && !suspicious) return false;
  const reason = raid ? 'دخول سريع يشبه الغارة' : 'حساب حديث الإنشاء';
  try {
    if (security('raid_action', 'timeout') === 'kick') { if (member.kickable) await member.kick(reason); }
    else if (member.moderatable) await member.timeout(10 * 60000, reason);
  } catch (error) {
    console.error('تعذر تنفيذ حماية الدخول:', error.message);
  }
  return true;
}

module.exports = {
  name: 'guildMemberAdd', once: false,
  async execute(client, member) {
    const members = (key, fallback) => getSystemSetting(member.guild.id, 'members', key, fallback);
    if (!member.user.bot) {
      const flagged = await protectJoin(member);
      if (!flagged && members('enabled', true)) {
        const roleId = members('member_role_id');
        if (roleId) await addSafeRole(member, roleId, 'الرتبة الآلية للعضوية');
        const channelId = members('welcome_channel_id');
        const channel = channelId && await member.guild.channels.fetch(channelId).catch(() => null);
        if (channel?.isTextBased()) {
          const text = String(members('welcome_message', 'مرحبًا {user} في {guild}!'))
            .replaceAll('{user}', `<@${member.id}>`).replaceAll('{guild}', member.guild.name);
          await channel.send(text.slice(0, 2000)).catch(() => {});
        }
      }
    }
    await updateStats(member.guild);
  }
};
