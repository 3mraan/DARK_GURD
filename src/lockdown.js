'use strict';
const { PermissionFlagsBits, OverwriteType } = require('discord.js');
const { db } = require('./database');

async function emergencyLockdown(guild) {
  let locked = 0;
  let failed = 0;
  for (const channel of guild.channels.cache.values()) {
    // الخيوط والفئات بلا رسائل أو بلا صلاحيات خاصة يتم تخطيها.
    if (!channel.permissionOverwrites || !channel.isTextBased?.()) continue;
    const existing = db.prepare('SELECT 1 FROM lockdown_snapshots WHERE guild_id=? AND channel_id=?').get(guild.id, channel.id);
    if (!existing) {
      const overwrites = [...channel.permissionOverwrites.cache.values()].map(overwrite => ({
        id: overwrite.id,
        type: overwrite.type,
        allow: overwrite.allow.bitfield.toString(),
        deny: overwrite.deny.bitfield.toString()
      }));
      db.prepare('INSERT INTO lockdown_snapshots (guild_id,channel_id,overwrites,locked_at) VALUES (?,?,?,?)')
        .run(guild.id, channel.id, JSON.stringify(overwrites), Date.now());
    }
    try {
      await channel.permissionOverwrites.edit(guild.roles.everyone, { SendMessages: false }, { reason: 'قفل طوارئ من DARK GUARD' });
      locked++;
    } catch (error) {
      failed++;
      console.error(`تعذر قفل القناة ${channel.id}:`, error.message);
    }
  }
  return { locked, failed };
}

// يعيد فقط ما غيّره القفل (إرسال الرسائل لرتبة الجميع) دون مسح تعديلات لاحقة.
async function restoreLockdown(guild) {
  const snapshots = db.prepare('SELECT * FROM lockdown_snapshots WHERE guild_id=?').all(guild.id);
  const remove = db.prepare('DELETE FROM lockdown_snapshots WHERE guild_id=? AND channel_id=?');
  let restored = 0;
  let failed = 0;
  for (const snapshot of snapshots) {
    try {
      const channel = await guild.channels.fetch(snapshot.channel_id);
      if (!channel?.permissionOverwrites) { remove.run(guild.id, snapshot.channel_id); continue; }
      const previous = JSON.parse(snapshot.overwrites).find(item => item.id === guild.id);
      let value = null;
      if (previous && (BigInt(previous.allow) & PermissionFlagsBits.SendMessages)) value = true;
      else if (previous && (BigInt(previous.deny) & PermissionFlagsBits.SendMessages)) value = false;
      await channel.permissionOverwrites.edit(guild.roles.everyone, { SendMessages: value },
        { reason: 'استعادة الحالة السابقة لقفل الطوارئ', type: OverwriteType.Role });
      remove.run(guild.id, snapshot.channel_id);
      restored++;
    } catch (error) {
      if (error?.code === 10003) { remove.run(guild.id, snapshot.channel_id); continue; }
      failed++;
      console.error(`تعذرت استعادة القناة ${snapshot.channel_id}:`, error.message);
    }
  }
  return { restored, failed };
}

module.exports = { emergencyLockdown, restoreLockdown };
