'use strict';
const { AuditLogEvent, Events } = require('discord.js');
const antiNuke = require('../anti-nuke');

const GUILD_FIELDS = ['name', 'icon', 'vanityURLCode', 'verificationLevel', 'explicitContentFilter', 'afkChannelId',
  'systemChannelId', 'rulesChannelId', 'defaultMessageNotifications', 'mfaLevel'];

const on = (name, execute) => ({ name, once: false, execute });

module.exports = [
  on('channelDelete', async (client, channel) => { if (channel.guild) await antiNuke.detect(channel.guild, AuditLogEvent.ChannelDelete, channel.id, 'حذف قناة'); }),
  on('channelCreate', async (client, channel) => { if (channel.guild) await antiNuke.detect(channel.guild, AuditLogEvent.ChannelCreate, channel.id, 'إنشاء قناة'); }),
  on('channelUpdate', async (client, oldChannel, newChannel) => { if (newChannel.guild) await antiNuke.detectOverwriteChanges(oldChannel, newChannel); }),
  on('roleDelete', async (client, role) => { if (role.guild) await antiNuke.detect(role.guild, AuditLogEvent.RoleDelete, role.id, 'حذف رتبة'); }),
  on('roleCreate', async (client, role) => { if (role.guild) await antiNuke.detect(role.guild, AuditLogEvent.RoleCreate, role.id, 'إنشاء رتبة'); }),
  on('roleUpdate', async (client, oldRole, newRole) => antiNuke.handleRoleUpdate(oldRole, newRole)),
  on('guildBanAdd', async (client, ban) => antiNuke.detect(ban.guild, AuditLogEvent.MemberBanAdd, ban.user.id, 'حظر عضو')),
  on('guildMemberRemove', async (client, member) => antiNuke.detect(member.guild, AuditLogEvent.MemberKick, member.id, 'طرد عضو')),
  on(Events.WebhooksUpdate, async (client, channel) => { if (channel.guild) await antiNuke.detectWebhookChange(channel.guild, channel.id); }),
  on('guildMemberAdd', async (client, member) => antiNuke.handleBotAdd(member)),
  on('guildUpdate', async (client, oldGuild, newGuild) => {
    if (GUILD_FIELDS.some(field => oldGuild[field] !== newGuild[field])) {
      await antiNuke.detect(newGuild, AuditLogEvent.GuildUpdate, newGuild.id, 'تغيير إعدادات الخادم الحساسة');
    }
  })
];
