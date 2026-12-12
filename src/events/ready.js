'use strict';
const cron = require('node-cron');
const { endDueGiveaways } = require('../giveaways');
const { getSystemSetting } = require('../config-utils');
const { scheduleAfkMove } = require('./voiceStateUpdate');

module.exports = {
  name: 'clientReady', once: true,
  async execute(client) {
    console.log(`DARK GUARD متصل باسم ${client.user.tag}`);
    cron.schedule('*/30 * * * * *', () => endDueGiveaways(client).catch(console.error));
    // إعادة مؤقتات مدة البقاء للأعضاء الموجودين في الصوت بعد إعادة التشغيل (يبدأ العد من جديد).
    for (const guild of client.guilds.cache.values()) {
      if (!getSystemSetting(guild.id, 'voice', 'enabled', true)) continue;
      for (const state of guild.voiceStates.cache.values()) {
        if (state.channelId && state.member) await scheduleAfkMove(guild, state.member, state.channelId);
      }
    }
  }
};
