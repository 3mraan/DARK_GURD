'use strict';
const { GatewayIntentBits } = require('discord.js');

// GuildWebhooks مطلوبة حتى يصل حدث webhooksUpdate.
const INTENTS = Object.freeze([
  GatewayIntentBits.Guilds,
  GatewayIntentBits.GuildMembers,
  GatewayIntentBits.GuildModeration,
  GatewayIntentBits.GuildWebhooks,
  GatewayIntentBits.GuildMessages,
  GatewayIntentBits.MessageContent,
  GatewayIntentBits.GuildVoiceStates
]);

module.exports = { INTENTS };
