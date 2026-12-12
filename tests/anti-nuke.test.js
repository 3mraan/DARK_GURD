'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { useTempDatabase, makeGuild, makeChannel, overwrite, audit } = require('./helpers/fakes');
useTempDatabase();
const { AuditLogEvent } = require('discord.js');
const { db, setConfig } = require('../src/database');
const antiNuke = require('../src/anti-nuke');
const handlers = require('../src/events/antiNuke');
const { INTENTS } = require('../src/intents');
const { GatewayIntentBits } = require('discord.js');
antiNuke.options.retryDelaysMs = [];

const channelUpdate = handlers.find(handler => handler.name === 'channelUpdate');
const run = (oldChannel, newChannel) => channelUpdate.execute({}, oldChannel, newChannel);

// خادم بعتبة 1 دون قفل، ليظهر أي عقاب فورًا.
function setup() {
  const guild = makeGuild();
  setConfig(guild.id, 'antinuke', 'settings', { threshold: 1, lockdown: false });
  const attacker = guild.addMember();
  return { guild, attacker };
}

const punished = member => member.actions.some(([kind]) => kind === 'timeout');
const processed = guild => db.prepare('SELECT COUNT(*) c FROM processed_audit_entries WHERE guild_id=?').get(guild.id).c;

function scenario(kind) {
  const { guild, attacker } = setup();
  const role = guild.addRole();
  const before = overwrite(role.id, ['ViewChannel']);
  const after = overwrite(role.id, ['ViewChannel', 'ManageMessages']);
  const channel = makeChannel(guild);
  const make = list => ({ ...channel, permissionOverwrites: { cache: new (require('discord.js').Collection)(list.map(o => [o.id, o])) } });
  const [oldList, newList, action] = {
    create: [[], [after], AuditLogEvent.ChannelOverwriteCreate],
    update: [[before], [after], AuditLogEvent.ChannelOverwriteUpdate],
    delete: [[before], [], AuditLogEvent.ChannelOverwriteDelete]
  }[kind];
  const entry = (extra = {}) => audit(guild, action, channel.id, attacker.id, { extra: { id: role.id, type: '0' }, ...extra });
  return { guild, attacker, role, channel, entry, action, fire: () => run(make(oldList), make(newList)) };
}

test('النية GuildWebhooks مطلوبة لوصول webhooksUpdate', () => {
  assert.ok(INTENTS.includes(GatewayIntentBits.GuildWebhooks));
});

for (const kind of ['create', 'update', 'delete']) {
  test(`يعاقب على ${kind} لصلاحيات قناة بإدخال مطابق`, async () => {
    const s = scenario(kind);
    s.entry();
    await s.fire();
    assert.ok(punished(s.attacker));
  });
}

test('يتجاهل إدخالًا قديمًا', async () => {
  const s = scenario('update');
  s.entry({ createdTimestamp: Date.now() - 60000 });
  await s.fire();
  assert.equal(punished(s.attacker), false);
});

test('لا يعيد معالجة الإدخال نفسه', async () => {
  const s = scenario('update');
  s.entry();
  await s.fire();
  await s.fire();
  assert.equal(s.attacker.actions.filter(([kind]) => kind === 'timeout').length, 1);
  assert.equal(processed(s.guild), 1);
});

test('يرفض قناة أو هدفًا أو نوعًا أو إجراءً أو قيمًا غير مطابقة', async () => {
  const wrong = [
    s => audit(s.guild, s.action, 'another-channel', s.attacker.id, { extra: { id: s.role.id, type: '0' } }),
    s => s.entry({ extra: { id: 'another-target', type: '0' } }),
    s => s.entry({ extra: { id: s.role.id, type: '1' } }),
    s => audit(s.guild, AuditLogEvent.ChannelOverwriteDelete, s.channel.id, s.attacker.id, { extra: { id: s.role.id } }),
    s => s.entry({ changes: [{ key: 'allow', new: '1' }] })
  ];
  for (const add of wrong) {
    const s = scenario('update');
    add(s);
    await s.fire();
    assert.equal(punished(s.attacker), false);
    assert.equal(processed(s.guild), 0);
  }
});

test('لا يعاقب المالك أو مستخدمًا موثوقًا أو رتبة موثوقة غير محملة', async () => {
  for (const trust of ['owner', 'user', 'role']) {
    const s = scenario('update');
    if (trust === 'owner') s.guild.ownerId = s.attacker.id;
    else {
      const id = trust === 'user' ? s.attacker.id : 'trusted-role';
      s.attacker.roles.cache.set('trusted-role', {});
      db.prepare('INSERT INTO trusted_entities VALUES (?,?,?,?,?)').run(s.guild.id, trust, id, 'x', Date.now());
    }
    s.entry();
    await s.fire();
    assert.equal(punished(s.attacker), false, trust);
  }
});

test('لا يعاقب دون تغيير في الصلاحيات أو على فعل البوت نفسه', async () => {
  const s = scenario('update');
  s.entry({ executor: { id: s.guild.client.user.id } });
  await s.fire();
  await run(s.channel, s.channel);
  assert.equal(punished(s.attacker), false);
});

test('الأفعال المختلطة تبلغ العتبة الإجمالية', async () => {
  const guild = makeGuild();
  setConfig(guild.id, 'antinuke', 'settings', { threshold: 3, total_threshold: 4, lockdown: false });
  const attacker = guild.addMember();
  const actions = [[AuditLogEvent.ChannelDelete, 'a'], [AuditLogEvent.ChannelDelete, 'b'], [AuditLogEvent.RoleDelete, 'c'], [AuditLogEvent.RoleDelete, 'd']];
  for (const [action, target] of actions) {
    assert.equal(punished(attacker), false);
    audit(guild, action, target, attacker.id);
    await antiNuke.detect(guild, action, target, `نوع ${action}`);
  }
  assert.ok(punished(attacker));
});

test('عتبة غير رقمية تعود للقيمة الافتراضية ولا تعاقب من أول فعل', async () => {
  const guild = makeGuild();
  setConfig(guild.id, 'antinuke', 'settings', { threshold: 'abc', lockdown: false });
  const attacker = guild.addMember();
  audit(guild, AuditLogEvent.ChannelDelete, 'a', attacker.id);
  await antiNuke.detect(guild, AuditLogEvent.ChannelDelete, 'a', 'حذف قناة');
  assert.equal(punished(attacker), false);
});

test('يطابق Webhook للقناة نفسها فقط', async () => {
  const { guild, attacker } = setup();
  audit(guild, AuditLogEvent.WebhookCreate, 'hook', attacker.id, { extra: { channel: { id: 'chan-a' } } });
  await antiNuke.detectWebhookChange(guild, 'chan-b');
  assert.equal(punished(attacker), false);
  await antiNuke.detectWebhookChange(guild, 'chan-a');
  assert.ok(punished(attacker));
});

test('يطابق قناة Webhook من changes بصيغة discord.js (old/new)', async () => {
  for (const change of [{ key: 'channel_id', new: 'chan-a' }, { key: 'channel_id', old: 'chan-a' }]) {
    const { guild, attacker } = setup();
    audit(guild, AuditLogEvent.WebhookDelete, 'hook', attacker.id, { changes: [change] });
    await antiNuke.detectWebhookChange(guild, 'chan-a');
    assert.ok(punished(attacker));
  }
});
