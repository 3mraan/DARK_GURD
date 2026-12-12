'use strict';
const { AuditLogEvent, PermissionFlagsBits } = require('discord.js');
const { getConfig, isTrusted, db } = require('../database');

const actionWindows=new Map();

async function findExecutor(guild,actionType){
  try{
    const logs=await guild.fetchAuditLogs({type:actionType,limit:1}); const entry=logs.entries.first();
    if(entry&&Date.now()-entry.createdTimestamp<15000)return entry.executor;
  }catch(error){console.error('تعذر قراءة سجل التدقيق للحماية:',error);}
  return null;
}

async function detect(guild,executorKind,actionType,description){
  if(!getConfig(guild.id,'antinuke','enabled',true))return;
  const executor=await findExecutor(guild,actionType); if(!executor||executor.id===clientId(guild)||isTrusted(guild,executor.id))return;
  const threshold=getConfig(guild.id,'antinuke','threshold',3); const window=getConfig(guild.id,'antinuke','window_ms',10000);
  const key=`${guild.id}:${executor.id}:${description}`; const now=Date.now(); const actions=(actionWindows.get(key)||[]).filter(time=>now-time<window); actions.push(now); actionWindows.set(key,actions);
  if(actions.length<threshold)return;
  actionWindows.delete(key); db.prepare('INSERT INTO security_actions (guild_id,user_id,kind,action,created_at) VALUES (?,?,?,?,?)').run(guild.id,executor.id,'anti_nuke','timeout',now);
  const member=await guild.members.fetch(executor.id).catch(()=>null);
  if(getConfig(guild.id,'antinuke','lockdown',true)){
    for(const channel of guild.channels.cache.values()){
      if(channel.isTextBased()) await channel.permissionOverwrites.edit(guild.roles.everyone,{SendMessages:false},{reason:'قفل طوارئ من DARK GUARD'}).catch(()=>{});
    }
  }
  if(member?.moderatable) await member.timeout(getConfig(guild.id,'antinuke','timeout_ms',3600000),'حماية Anti-Nuke').catch(()=>{});
  const owner=await guild.fetchOwner().catch(()=>null); await owner?.send(`🚨 كشف DARK GUARD نشاطًا مشبوهًا في ${guild.name}: ${description} بواسطة <@${executor.id}>. تم تطبيق الإيقاف المؤقت وقفل الطوارئ وفق إعداداتك.`).catch(()=>{});
}

function clientId(guild){return guild.client.user.id;}

module.exports=[
 {name:'channelDelete',once:false,execute:async(client,channel)=>{if(channel.guild)await detect(channel.guild,channel.guild.id,AuditLogEvent.ChannelDelete,'حذف عدد كبير من القنوات');}},
 {name:'channelCreate',once:false,execute:async(client,channel)=>{if(channel.guild)await detect(channel.guild,channel.guild.id,AuditLogEvent.ChannelCreate,'إنشاء عدد كبير من القنوات');}},
 {name:'roleDelete',once:false,execute:async(client,role)=>{if(role.guild)await detect(role.guild,role.guild.id,AuditLogEvent.RoleDelete,'حذف عدد كبير من الرتب');}},
 {name:'roleCreate',once:false,execute:async(client,role)=>{if(role.guild)await detect(role.guild,role.guild.id,AuditLogEvent.RoleCreate,'إنشاء عدد كبير من الرتب');}},
 {name:'roleUpdate',once:false,execute:async(client,oldRole,newRole)=>{if(newRole.guild&&oldRole.permissions.bitfield!==newRole.permissions.bitfield)await detect(newRole.guild,newRole.guild.id,AuditLogEvent.RoleUpdate,'تعديل خطير في صلاحيات الرتب');}},
 {name:'guildBanAdd',once:false,execute:async(client,ban)=>detect(ban.guild,ban.guild.id,AuditLogEvent.MemberBanAdd,'حظر أعضاء بشكل غير معتاد')},
 {name:'webhookUpdate',once:false,execute:async(client,channel)=>{if(channel.guild)await detect(channel.guild,channel.guild.id,AuditLogEvent.WebhookCreate,'إنشاء أو تعديل Webhook');}},
 {name:'guildUpdate',once:false,execute:async(client,oldGuild,newGuild)=>detect(newGuild,newGuild.id,AuditLogEvent.GuildUpdate,'تعديل خطير لإعدادات الخادم')}
];