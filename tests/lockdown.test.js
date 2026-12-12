'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { useTempDatabase, makeGuild, makeChannel, overwrite } = require('./helpers/fakes');
useTempDatabase();
const { db } = require('../src/database');
const { emergencyLockdown, restoreLockdown } = require('../src/lockdown');

const snapshots = guild => db.prepare('SELECT COUNT(*) c FROM lockdown_snapshots WHERE guild_id=?').get(guild.id).c;

test('القفل يتخطى الخيوط والاستعادة تعيد الحالة السابقة فقط', async () => {
  const guild = makeGuild();
  makeChannel(guild, [], { permissionOverwrites: undefined });
  const open = makeChannel(guild);
  const allowed = makeChannel(guild, [overwrite(guild.id, ['SendMessages'])]);
  const denied = makeChannel(guild, [overwrite(guild.id, [], ['SendMessages'])]);
  assert.deepEqual(await emergencyLockdown(guild), { locked: 3, failed: 0 });
  for (const channel of [open, allowed, denied]) channel.edits.length = 0;
  assert.deepEqual(await restoreLockdown(guild), { restored: 3, failed: 0 });
  assert.equal(open.edits[0][1].SendMessages, null);
  assert.equal(allowed.edits[0][1].SendMessages, true);
  assert.equal(denied.edits[0][1].SendMessages, false);
  assert.equal(snapshots(guild), 0);
});

test('فشل الاستعادة يبقي اللقطة لإعادة المحاولة', async () => {
  const guild = makeGuild();
  const channel = makeChannel(guild);
  await emergencyLockdown(guild);
  channel.permissionOverwrites.edit = async () => { throw new Error('Missing Permissions'); };
  assert.deepEqual(await restoreLockdown(guild), { restored: 0, failed: 1 });
  assert.equal(snapshots(guild), 1);
});

test('يقرأ لقطات الإصدار السابق دون حقل type', async () => {
  const guild = makeGuild();
  const channel = makeChannel(guild);
  db.prepare('INSERT INTO lockdown_snapshots VALUES (?,?,?,?)').run(guild.id, channel.id, JSON.stringify([{ id: guild.id, allow: '0', deny: '0' }]), 1);
  assert.deepEqual(await restoreLockdown(guild), { restored: 1, failed: 0 });
});
