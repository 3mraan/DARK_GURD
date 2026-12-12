'use strict';
const { getConfig } = require('../database');
const { getSystemSetting } = require('../config-utils');
const { VoiceTimeoutTracker } = require('../security-utils');

const voiceTimeouts = new VoiceTimeoutTracker();

async function scheduleAfkMove(guild, member, channelId) {
  voiceTimeouts.cancel(guild.id, member.id);
  if (member.user?.bot) return;
  const timeout = Number(getSystemSetting(guild.id, 'voice', 'voice_timeout_ms',
    getSystemSetting(guild.id, 'voice', 'afk_timeout_ms', 900000)));
  const destinationId = getSystemSetting(guild.id, 'voice', 'afk_channel_id');
  const exemptIds = getSystemSetting(guild.id, 'voice', 'exempt_role_ids', []);
  if (!destinationId || destinationId === channelId || exemptIds.some(id => member.roles.cache.has(id))) return;

  voiceTimeouts.reset(guild.id, member.id, async () => {
    try {
      const current = guild.members.cache.get(member.id);
      if (!current?.voice.channelId || current.voice.channelId !== channelId) return;
      if (exemptIds.some(id => current.roles.cache.has(id))) return;
      const destination = await guild.channels.fetch(destinationId).catch(() => null);
      if (destination?.isVoiceBased()) await current.voice.setChannel(destination, 'نقل بعد انتهاء مدة البقاء المحددة في القناة الصوتية').catch(() => {});
    } catch (error) {
      console.error('تعذر نقل عضو بعد انتهاء مدة القناة الصوتية:', error);
    }
  }, timeout);
}

module.exports={name:'voiceStateUpdate',once:false,async execute(client,oldState,newState){
  const guild = newState.guild;
  if (!guild) return;
  const member = newState.member;
  if (!getSystemSetting(guild.id,'voice','enabled',true)) {
    if (member) voiceTimeouts.cancel(guild.id, member.id);
    return;
  }

  if (!member) return;
  if (!newState.channelId) {
    voiceTimeouts.cancel(guild.id, member.id);
    return;
  }

  const destinationId = getSystemSetting(guild.id, 'voice', 'afk_channel_id');
  if (newState.channelId === destinationId) {
    voiceTimeouts.cancel(guild.id, member.id);
    return;
  }

  if (oldState.channelId !== newState.channelId) {
    const restrictions=getSystemSetting(guild.id,'voice','restricted_channels',{});
    const allowedRoles=restrictions[newState.channelId]||[];
    if(allowedRoles.length && !allowedRoles.some(roleId=>member.roles.cache.has(roleId))){
      await member.voice.disconnect('القناة الصوتية مقيدة برتب محددة').catch(()=>{});
      return;
    }

    const limits=getSystemSetting(guild.id,'voice','channel_limits',{});
    const maximum=Number(limits[newState.channelId]||0);
    if(maximum>0){
      const count=newState.channel?.members?.size||0;
      if(count>maximum){
        await member.voice.disconnect('وصلت القناة الصوتية إلى الحد الأقصى').catch(()=>{});
        return;
      }
    }

    await scheduleAfkMove(guild, member, newState.channelId);
  }
}, cancelAfkTimer: voiceTimeouts.cancel.bind(voiceTimeouts), inactivityTimers: voiceTimeouts.timers, voiceTimeouts, scheduleAfkMove};