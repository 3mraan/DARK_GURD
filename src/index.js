'use strict';
require('dotenv').config();

const { Client, Partials, Collection } = require('discord.js');
const fs = require('node:fs');
const path = require('node:path');
const { INTENTS } = require('./intents');

if (!process.env.DISCORD_TOKEN && process.env.TEST_MODE !== '1') {
  console.error('❌ يرجى ضبط DISCORD_TOKEN في ملف .env');
  process.exit(1);
}
if (process.env.TEST_MODE === '1') {
  console.log('✅ تم تمرير فحص تشغيل DARK GUARD في وضع الاختبار من دون اتصال دسكورد.');
  process.exit(0);
}

const client = new Client({
  intents: [...INTENTS],
  allowedMentions: { parse: ['users'] },
  partials: [Partials.Channel, Partials.Message, Partials.GuildMember]
});

client.commands = new Collection();

function loadEvents() {
  const eventDir = path.join(__dirname, 'events');
  if (!fs.existsSync(eventDir)) return;
  for (const file of fs.readdirSync(eventDir).filter(name => name.endsWith('.js'))) {
    const loaded = require(path.join(eventDir, file));
    const events = Array.isArray(loaded) ? loaded : [loaded];
    for (const event of events) {
      const run = (...args) => Promise.resolve(event.execute(client, ...args))
        .catch(error => console.error(`خطأ في معالج الحدث ${event.name}:`, error));
      if (event.once) client.once(event.name, run);
      else client.on(event.name, run);
    }
  }
}

loadEvents();
client.on('error', error => console.error('خطأ في اتصال دسكورد:', error));

async function shutdown(signal) {
  console.log(`إيقاف DARK GUARD بسبب ${signal}`);
  client.destroy();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', error => console.error('خطأ غير معالج:', error));

client.login(process.env.DISCORD_TOKEN).catch(error => {
  console.error('فشل اتصال دسكورد:', error);
  process.exit(1);
});