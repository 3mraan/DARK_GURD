'use strict';
const { PermissionFlagsBits } = require('discord.js');
const { isTrusted } = require('./database');

const DANGEROUS_NAMES = ['Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'ManageWebhooks', 'ManageMessages',
  'BanMembers', 'KickMembers', 'ModerateMembers', 'MentionEveryone', 'ViewAuditLog', 'MoveMembers', 'ManageNicknames'];

function dangerousBits() {
  return DANGEROUS_NAMES.reduce((bits, name) => bits | PermissionFlagsBits[name], 0n);
}

function isDangerousRole(role) {
  return (BigInt(role?.permissions?.bitfield ?? 0n) & dangerousBits()) !== 0n;
}

// سبب عربي يمنع منح الرتبة تلقائيًا، أو null إذا كانت آمنة.
function assignableRoleProblem(role, guild, actor) {
  if (!role) return 'الرتبة غير موجودة.';
  if (role.id === guild.id) return 'لا يمكن استخدام رتبة الجميع.';
  if (role.managed) return 'هذه رتبة تديرها خدمة خارجية ولا يمكن منحها.';
  if (isDangerousRole(role)) return 'لا يمكن منح رتبة تحمل صلاحيات إدارية تلقائيًا.';
  if (role.editable === false) return 'رتبة البوت يجب أن تكون أعلى من هذه الرتبة.';
  if (actor && actor.id !== guild.ownerId && actor.roles?.highest && role.position >= actor.roles.highest.position) {
    return 'لا يمكنك تخصيص رتبة أعلى من رتبتك أو مساوية لها.';
  }
  return null;
}

async function addSafeRole(member, roleId, reason) {
  const role = member.guild.roles.cache.get(roleId);
  if (assignableRoleProblem(role, member.guild)) return false;
  try { await member.roles.add(roleId, reason); return true; } catch (error) {
    console.error('تعذر منح الرتبة:', error.message);
    return false;
  }
}

// إعدادات الحماية لا يغيرها إلا المالك أو الموثوقون.
function canManageProtection(interaction) {
  return interaction.user.id === interaction.guild.ownerId || isTrusted(interaction.guild, interaction.user.id);
}

module.exports = { dangerousBits, isDangerousRole, assignableRoleProblem, addSafeRole, canManageProtection };
