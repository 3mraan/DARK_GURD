'use strict';

const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');

const AR = {
  ok: '✅', error: '❌', warn: '⚠️', shield: '🛡️', level: '✨', ticket: '🎫'
};

function embed(title, description, color = 0x2F3136) {
  return new EmbedBuilder().setTitle(title).setDescription(description).setColor(color).setTimestamp();
}

function hasGuildPermission(member, permissions) {
  return member.permissions.has(permissions);
}

function canManage(target, moderator) {
  if (target.id === target.guild.ownerId) return false;
  if (target.id === moderator.id) return false;
  if (moderator.id === target.guild.ownerId) return true;
  if (target.roles && moderator.roles.highest && target.roles.highest.position >= moderator.roles.highest.position) return false;
  return true;
}

function arabicTime(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return [days && `${days} يوم`, hours && `${hours} ساعة`, minutes && `${minutes} دقيقة`].filter(Boolean).join('، ') || 'أقل من دقيقة';
}

function replyError(interaction, text) {
  return interaction.replied || interaction.deferred
    ? interaction.editReply({ embeds: [embed(`${AR.error} تعذر التنفيذ`, text, 0xE74C3C)] })
    : interaction.reply({ embeds: [embed(`${AR.error} تعذر التنفيذ`, text, 0xE74C3C)], ephemeral: true });
}

module.exports = { AR, embed, hasGuildPermission, canManage, arabicTime, replyError, PermissionFlagsBits };