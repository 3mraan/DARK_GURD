'use strict';
const { getSystemSetting } = require('../config-utils');
const { updateStats } = require('../stats');

module.exports={name:'guildMemberRemove',once:false,async execute(client,member){
  if(getSystemSetting(member.guild.id,'members','enabled',true)){
    const channelId=getSystemSetting(member.guild.id,'members','goodbye_channel_id');
    const channel=channelId&&await member.guild.channels.fetch(channelId).catch(()=>null);
    if(channel?.isTextBased()){
      const text=getSystemSetting(member.guild.id,'members','goodbye_message','غادر {user} الخادم.')
        .replaceAll('{user}',member.user?.tag||member.id).replaceAll('{guild}',member.guild.name);
      await channel.send(text).catch(()=>{});
    }
  }
  await updateStats(member.guild);
}};
