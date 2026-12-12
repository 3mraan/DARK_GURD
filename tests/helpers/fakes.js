'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// قاعدة بيانات مؤقتة مستقلة لكل ملف اختبار. استدع قبل تحميل src.
function useTempDatabase() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dark-guard-test-'));
  process.env.DATABASE_PATH = path.join(dir, 'test.sqlite');
  return dir;
}

let counter = 0;
const nextId = () => String(100000 + ++counter);

function makeGuild() {
  const { Collection, PermissionFlagsBits } = require('discord.js');
  const guild = {
    id: nextId(), name: 'خادم', ownerId: nextId(), memberCount: 0, audit: [], ownerMessages: [],
    client: { user: { id: nextId() } },
    async fetchAuditLogs({ type }) { return { entries: new Collection(this.audit.filter(e => e.action === type).map(e => [e.id, e])) }; },
    async fetchOwner() { return { send: async text => guild.ownerMessages.push(text) }; }
  };
  guild.roles = { everyone: { id: guild.id }, cache: new Collection() };
  guild.members = {
    cache: new Collection(), all: new Collection(),
    async fetch(id) {
      if (id === undefined) return this.cache;
      const member = this.all.get(id);
      if (!member) throw Object.assign(new Error('unknown member'), { code: 10007 });
      this.cache.set(id, member);
      return member;
    }
  };
  guild.channels = {
    cache: new Collection(),
    async fetch(id) {
      const channel = this.cache.get(id);
      if (!channel) throw Object.assign(new Error('unknown channel'), { code: 10003 });
      return channel;
    }
  };
  guild.addMember = (id = nextId(), extra = {}) => {
    const member = {
      id, guild, moderatable: true, kickable: true, bannable: true, actions: [],
      user: { id, bot: false, createdTimestamp: 0, tag: `user${id}`, username: `user${id}` },
      permissions: { has: () => false },
      roles: { cache: new Collection(), highest: { position: 1 }, async add(r) { member.actions.push(['addRole', r]); }, async remove(r) { member.actions.push(['removeRoles', r]); } },
      async timeout(ms) { member.actions.push(['timeout', ms]); },
      async kick() { member.actions.push(['kick']); },
      async ban() { member.actions.push(['ban']); },
      async send() {},
      ...extra
    };
    guild.members.all.set(id, member);
    return member;
  };
  guild.addRole = (bits = [], extra = {}) => {
    const id = nextId();
    const role = { id, position: 1, managed: false, editable: true,
      permissions: { bitfield: bits.reduce((sum, name) => sum | PermissionFlagsBits[name], 0n) }, ...extra };
    guild.roles.cache.set(id, role);
    return role;
  };
  return guild;
}

function overwrite(id, allow = [], deny = [], type = 0) {
  const { PermissionFlagsBits } = require('discord.js');
  const field = list => ({ bitfield: list.reduce((sum, name) => sum | PermissionFlagsBits[name], 0n) });
  return { id, type, allow: field(allow), deny: field(deny) };
}

function makeChannel(guild, overwrites = [], extra = {}) {
  const { Collection } = require('discord.js');
  const id = nextId();
  const channel = {
    id, guild, edits: [], isTextBased: () => true,
    permissionOverwrites: {
      cache: new Collection(overwrites.map(item => [item.id, item])),
      async edit(target, permissions) { channel.edits.push([target.id ?? target, permissions]); }
    },
    ...extra
  };
  guild.channels.cache.set(id, channel);
  return channel;
}

function audit(guild, action, targetId, executorId, extra = {}) {
  const entry = { id: nextId(), action, targetId, executor: { id: executorId }, createdTimestamp: Date.now() - 100, changes: [], extra: null, ...extra };
  guild.audit.push(entry);
  return entry;
}

function interaction(guild, member, extra = {}) {
  const replies = [];
  const record = kind => async payload => { replies.push([kind, payload]); };
  const i = {
    guild, guildId: guild.id, member, user: member.user, replies, replied: false, deferred: false,
    memberPermissions: { has: () => true }, client: guild.client,
    inGuild: () => true, isChatInputCommand: () => false, isButton: () => false, isStringSelectMenu: () => false,
    isChannelSelectMenu: () => false, isRoleSelectMenu: () => false, isModalSubmit: () => false,
    async deferReply() { i.deferred = true; },
    reply: record('reply'), editReply: record('editReply'), update: record('update'), showModal: record('modal'),
    ...extra
  };
  return i;
}

module.exports = { useTempDatabase, nextId, makeGuild, makeChannel, overwrite, audit, interaction };
