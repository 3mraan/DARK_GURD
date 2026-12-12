'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { useTempDatabase, nextId, makeGuild, makeChannel, interaction } = require('./helpers/fakes');
const tempDir = useTempDatabase();
const { Collection } = require('discord.js');
const { db, getConfig, setConfig } = require('../src/database');
const dashboard = require('../src/dashboard');
const interactionCreate = require('../src/events/interactionCreate');
const giveaways = require('../src/giveaways');
const protection = require('../src/message-protection');
const { getContentViolation } = require('../src/content-filter');
const { assignableRoleProblem } = require('../src/permissions');
const guildMemberAdd = require('../src/events/guildMemberAdd');
const { commands } = require('../src/deploy-commands');

const json = value => value.toJSON();
const lastText = i => JSON.stringify(i.replies.at(-1)[1], (key, value) => value?.toJSON ? value.toJSON() : value);

// يمرر التفاعل بنفس توقيع المحمّل: execute(client, interaction).
const send = i => interactionCreate.execute({}, i);
const command = (i, name, values = {}) => Object.assign(i, {
  isChatInputCommand: () => true, commandName: name,
  options: { getString: k => values[k] ?? null, getInteger: k => values[k] ?? null, getMember: k => values[k] ?? null, getChannel: k => values[k] ?? null }
});
const button = (i, customId) => Object.assign(i, { isButton: () => true, customId });
const modal = (i, customId, value) => Object.assign(i, { isModalSubmit: () => true, customId, fields: { getTextInputValue: () => value } });

test('كل صفحات اللوحة ضمن حدود دسكورد (5 صفوف)', () => {
  const pages = Object.keys(dashboard.SECTIONS).flatMap(section => [0, 1].map(page => dashboard.renderSection(section, page)));
  pages.push(dashboard.mainMenu(), dashboard.renderVoiceChannel('123'));
  for (const view of pages) {
    assert.ok(view.components.length <= 5);
    const ids = view.components.flatMap(row => json(row).components.map(component => component.custom_id ?? component.CustomId));
    assert.equal(new Set(ids).size, ids.length);
  }
});

test('/config و/warn يعملان عبر توقيع المحمّل', async () => {
  const guild = makeGuild();
  const moderator = guild.addMember(guild.ownerId);
  const target = guild.addMember();
  const config = command(interaction(guild, moderator), 'config');
  await send(config);
  assert.equal(config.replies[0][0], 'reply');
  for (let n = 0; n < 3; n++) await send(command(interaction(guild, moderator), 'warn', { member: target, reason: 'سبب' }));
  assert.deepEqual(target.actions, [['timeout', 3600000]]);
});

test('إعدادات اللوحة تُحفظ وتقرأ، والقيم غير الصالحة تُرفض', async () => {
  const guild = makeGuild();
  const owner = guild.addMember(guild.ownerId);
  await send(modal(interaction(guild, owner), 'dg:modal:security', '{"raid_threshold":3,"anti_suspicious":false,"raid_action":"kick"}'));
  assert.equal(getConfig(guild.id, 'security', 'raid_threshold'), 3);
  const joiners = [1, 2, 3].map(() => guild.addMember());
  for (const member of joiners) await guildMemberAdd.execute({}, member);
  assert.deepEqual(joiners.map(member => member.actions.length), [0, 0, 1]);
  const bad = interaction(guild, owner);
  await send(modal(bad, 'dg:modal:security', '{"spam_threshold":"abc"}'));
  assert.match(lastText(bad), /قيمة غير صالحة/);
  assert.equal(getConfig(guild.id, 'security', 'raid_threshold'), 3);
});

test('مدير غير موثوق لا يغير إعدادات الحماية', async () => {
  const guild = makeGuild();
  const admin = guild.addMember();
  const i = interaction(guild, admin);
  await send(modal(i, 'dg:modal:antinuke', '{"threshold":100}'));
  assert.match(lastText(i), /الموثوقين/);
  assert.equal(getConfig(guild.id, 'antinuke', 'settings'), null);
});

test('مكافآت المستويات تُكتب، والرتب الإدارية تُرفض', async () => {
  const guild = makeGuild();
  const owner = guild.addMember(guild.ownerId);
  const safe = guild.addRole();
  const adminRole = guild.addRole(['Administrator']);
  assert.ok(assignableRoleProblem(adminRole, guild));
  await send(modal(interaction(guild, owner), 'dg:modal:levels', JSON.stringify({ rewards: { 2: safe.id } })));
  assert.equal(db.prepare('SELECT role_id FROM xp_rewards WHERE guild_id=? AND level=2').get(guild.id).role_id, safe.id);
  await send(modal(interaction(guild, owner), 'dg:modal:levels', JSON.stringify({ rewards: { 2: adminRole.id } })));
  assert.equal(db.prepare('SELECT role_id FROM xp_rewards WHERE guild_id=? AND level=2').get(guild.id).role_id, safe.id);
});

test('حد القناة الصوتية يُحفظ ويُزال', async () => {
  const guild = makeGuild();
  const owner = guild.addMember(guild.ownerId);
  await send(modal(interaction(guild, owner), 'dg:modal:voice_limit:555', '4'));
  assert.deepEqual(getConfig(guild.id, 'voice', 'channel_limits'), { 555: 4 });
  await send(modal(interaction(guild, owner), 'dg:modal:voice_limit:555', '0'));
  assert.deepEqual(getConfig(guild.id, 'voice', 'channel_limits'), {});
});

test('التحقق دون رتبة مضبوطة لا يدّعي النجاح', async () => {
  const guild = makeGuild();
  const i = button(interaction(guild, guild.addMember()), 'dg:verify');
  await send(i);
  assert.doesNotMatch(lastText(i), /تم التحقق/);
});

test('دورة التذكرة: فتح واستلام وإغلاق بنسخة وإعادة فتح', async () => {
  const guild = makeGuild();
  const user = guild.addMember();
  const staff = guild.addMember(guild.ownerId);
  let channel;
  guild.channels.create = async () => {
    channel = makeChannel(guild, [], { send: async () => {} });
    channel.messages = { fetch: async () => new Collection([['1', { id: '1', createdAt: new Date(0), author: { tag: 'u' }, content: 'مشكلتي', attachments: new Map() }]]) };
    return channel;
  };
  await send(button(interaction(guild, user), 'dg:ticket_open:عام'));
  await send(button(interaction(guild, user), 'dg:ticket_open:عام'));
  assert.equal(db.prepare('SELECT COUNT(*) c FROM tickets WHERE guild_id=?').get(guild.id).c, 1);
  const act = async (member, id) => { const i = button(interaction(guild, member, { channelId: channel.id, channel }), id); await send(i); return i; };
  await act(user, 'dg:ticket_close');
  const status = () => db.prepare('SELECT status,claimer_id FROM tickets WHERE guild_id=?').get(guild.id);
  assert.equal(status().status, 'open');
  await act(staff, 'dg:ticket_claim');
  assert.equal(status().claimer_id, staff.id);
  const cwd = process.cwd();
  process.chdir(tempDir);
  try { await act(staff, 'dg:ticket_close'); } finally { process.chdir(cwd); }
  assert.equal(status().status, 'closed');
  const file = fs.readdirSync(`${tempDir}/data/transcripts`)[0];
  assert.match(fs.readFileSync(`${tempDir}/data/transcripts/${file}`, 'utf8'), /مشكلتي/);
  await act(staff, 'dg:ticket_reopen');
  assert.equal(status().status, 'open');
});

test('المسابقة: لا إعادة سحب قبل الانتهاء، وتنتهي مرة واحدة', async () => {
  const guild = makeGuild();
  const host = guild.addMember(guild.ownerId);
  const player = guild.addMember();
  const id = nextId();
  let announced = 0;
  const channel = makeChannel(guild);
  channel.messages = { fetch: async () => ({ reply: async () => { announced++; }, edit: async () => {} }) };
  db.prepare('INSERT INTO giveaways (message_id,guild_id,channel_id,host_id,prize,winner_count,ends_at,participants) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, guild.id, channel.id, host.id, 'جائزة', 1, Date.now() - 1, JSON.stringify([player.id, 'left-the-server']));
  const early = command(interaction(guild, host), 'reroll', { message_id: id });
  await send(early);
  assert.match(lastText(early), /قبل انتهاء/);
  const client = { channels: { fetch: async () => channel } };
  await Promise.all([giveaways.endDueGiveaways(client), giveaways.endDueGiveaways(client)]);
  assert.equal(announced, 1);
  assert.deepEqual(JSON.parse(db.prepare('SELECT winners FROM giveaways WHERE message_id=?').get(id).winners), [player.id]);
});

test('مسابقة قناتها محذوفة تنتهي دون إعادة محاولة', async () => {
  const id = nextId();
  db.prepare('INSERT INTO giveaways (message_id,guild_id,channel_id,host_id,prize,winner_count,ends_at) VALUES (?,?,?,?,?,?,?)').run(id, 'g', 'gone', 'h', 'x', 1, 1);
  await giveaways.endDueGiveaways({ channels: { fetch: async () => { throw Object.assign(new Error('x'), { code: 10003 }); } } });
  assert.equal(db.prepare('SELECT ended FROM giveaways WHERE message_id=?').get(id).ended, 1);
});

test('فلتر الروابط يمنع تجاوز قائمة السماح', () => {
  const settings = { allowed_domains: ['discord.com'] };
  assert.ok(getContentViolation('https://evil.example?x=.discord.com', settings));
  assert.ok(getContentViolation('https://discord.com@evil.example', settings));
  assert.equal(getContentViolation('https://cdn.discord.com/a', settings), null);
});

test('المرفقات بلا نص لا تعد تكرارًا، و@everyone إشارة جماعية', () => {
  const message = content => ({ guild: { id: 'g' }, author: { id: nextId() }, content, mentions: { users: new Map(), roles: new Map() } });
  const empty = message('');
  for (let n = 0; n < 4; n++) assert.equal(protection.findViolation(empty, {}, 1000000 + n * 2000), null);
  assert.equal(protection.findViolation(message('@everyone'), {}), 'إشارات جماعية غير معتادة');
});

test('صلاحيات الأوامر الافتراضية صحيحة', () => {
  const perms = name => commands.find(item => item.name === name).default_member_permissions;
  assert.equal(perms('timeout'), String(1n << 40n));
  assert.equal(perms('lock'), String(1n << 4n));
  assert.equal(perms('slowmode'), String(1n << 4n));
});
