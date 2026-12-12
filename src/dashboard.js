'use strict';
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ChannelSelectMenuBuilder, RoleSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ChannelType, PermissionFlagsBits } = require('discord.js');
const { db, getConfig, setConfig } = require('./database');
const { embed, AR, replyError } = require('./utils');
const { configKey } = require('./config-utils');
const { assignableRoleProblem, canManageProtection } = require('./permissions');

const SECTIONS = {
  security: ['الأمان والحماية', 'تحكم في الرسائل والروابط والدخول المشبوه.', 'الرسائل والروابط والغارات'],
  antinuke: ['الحماية من الانهيار', 'رصد التعديلات الجماعية على القنوات والرتب والأعضاء.', 'القنوات والرتب وWebhook والحظر'],
  moderation: ['الإدارة والعقوبات', 'عتبات الإنذارات والإجراءات التصاعدية.', 'الإنذارات والعقوبات'],
  members: ['العضوية', 'قنوات الترحيب والوداع والتحقق والرتب.', 'الترحيب والوداع والتحقق'],
  levels: ['المستويات والخبرة', 'الخبرة والتبريد ورتب المكافآت.', 'الخبرة والمكافآت'],
  tickets: ['التذاكر', 'فئة التذاكر وقناة اللوحة ورتبة الموظفين والأنواع.', 'اللوحة والفئات والموظفون'],
  voice: ['الصوت', 'قناة AFK ومدة البقاء (وليست كشف عدم الكلام) وقيود القنوات.', 'الحدود ومدة البقاء والرتب'],
  giveaways: ['المسابقات', 'تفعيل نظام المسابقات. تُضبط كل مسابقة من الأمر /giveaway.', 'تفعيل وتعطيل'],
  stats: ['إحصاءات الخادم', 'قنوات عدادات الأعضاء والبوتات.', 'الأعضاء والبوتات'],
  custom: ['الأوامر المخصصة', 'تفعيل النظام. تُدار الأوامر من /custom.', 'إنشاء وتعديل وحذف']
};
const PROTECTED = new Set(['security', 'antinuke']);

const int = (min, max) => ({ check: value => Number.isInteger(value) && value >= min && value <= max, hint: `عدد صحيح من ${min} إلى ${max}` });
const bool = { check: value => typeof value === 'boolean', hint: 'true أو false' };
const oneOf = (...values) => ({ check: value => values.includes(value), hint: values.join(' أو ') });
const text = { check: value => typeof value === 'string' && value.length > 0 && value.length <= 2000, hint: 'نص حتى 2000 حرف' };
const SCHEMAS = {
  security: {
    anti_spam: bool, spam_threshold: int(1, 100), spam_window_ms: int(1000, 600000), anti_mass_mentions: bool, mention_threshold: int(1, 99),
    anti_invite: bool, anti_link: bool, anti_duplicate: bool, duplicate_threshold: int(1, 100), duplicate_window_ms: int(1000, 600000),
    allowed_domains: { check: value => Array.isArray(value) && value.every(item => typeof item === 'string'), hint: 'قائمة نطاقات' },
    punishment: oneOf('delete', 'warn', 'timeout', 'kick', 'ban'), timeout_minutes: int(1, 40320), anti_raid: bool,
    raid_threshold: int(2, 1000), raid_window_ms: int(1000, 600000), raid_action: oneOf('timeout', 'kick'),
    anti_suspicious: bool, suspicious_account_hours: int(0, 8760)
  },
  antinuke: {
    threshold: int(1, 100), total_threshold: int(1, 500), window_ms: int(1000, 600000), timeout_ms: int(1000, 2419200000),
    lockdown: bool, unauthorized_bot_add: bool, strip_roles: bool, revert_dangerous_permissions: bool
  },
  moderation: {
    command_limit: int(1, 1000),
    thresholds: {
      check: value => Array.isArray(value) && value.every(rule => rule && Number.isInteger(rule.count) && rule.count > 0 && ['timeout', 'kick', 'ban'].includes(rule.action)
        && (rule.minutes === undefined || int(1, 40320).check(rule.minutes))),
      hint: 'قائمة مثل [{"count":3,"action":"timeout","minutes":60}]'
    }
  },
  members: { welcome_message: text, goodbye_message: text },
  levels: {
    xp_reward: int(0, 10000), cooldown_ms: int(0, 86400000),
    rewards: {
      check: value => value && typeof value === 'object' && !Array.isArray(value)
        && Object.entries(value).every(([level, roleId]) => /^[1-9]\d{0,2}$/.test(level) && /^\d{5,25}$/.test(String(roleId))),
      hint: 'كائن مثل {"5":"معرّف الرتبة"}'
    }
  },
  tickets: {
    categories: {
      check: value => Array.isArray(value) && value.length >= 1 && value.length <= 5
        && value.every(item => typeof item === 'string' && item.trim() && item.length <= 40 && !item.includes(':')),
      hint: 'من 1 إلى 5 أسماء بدون النقطتين'
    }
  }
};

function sectionConfig(section) {
  const [title, description] = SECTIONS[section] || ['الإعداد', 'إعدادات هذا القسم.'];
  return { title, text: description };
}

const row = (...components) => new ActionRowBuilder().addComponents(...components);
const button = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const channelSelect = (id, placeholder, type) => row(new ChannelSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).setChannelTypes(type));
const roleSelect = (id, placeholder, min = 1, max = 1) => row(new RoleSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).setMinValues(min).setMaxValues(max));

function mainMenu() {
  const options = Object.entries(SECTIONS).map(([value, [label, , description]]) => ({ value, label, description }));
  return {
    embeds: [embed('لوحة إعداد DARK GUARD', 'اختر قسمًا لإدارة إعداداته. جميع الاختيارات تحفظ في قاعدة الخادم.', 0x5865F2)],
    components: [row(new StringSelectMenuBuilder().setCustomId('dg:section').setPlaceholder('اختر قسمًا للتخصيص').addOptions(options))]
  };
}

// لا يتجاوز أي عرض خمسة صفوف (حد دسكورد)، لذلك تقسم بعض الأقسام إلى صفحتين.
function renderSection(section, page = 0) {
  const config = sectionConfig(section);
  const rows = [row(new StringSelectMenuBuilder().setCustomId(`dg:toggle:${section}`).setPlaceholder('تفعيل أو تعطيل النظام')
    .addOptions([{ label: 'تفعيل النظام', value: 'enable' }, { label: 'تعطيل النظام', value: 'disable' }]))];
  const buttons = [];
  if (section === 'members' && page === 0) {
    rows.push(channelSelect('dg:channel:members:welcome', 'قناة الترحيب', ChannelType.GuildText),
      channelSelect('dg:channel:members:goodbye', 'قناة وداع الأعضاء', ChannelType.GuildText),
      channelSelect('dg:channel:members:verification', 'قناة التحقق', ChannelType.GuildText));
    buttons.push(button('dg:page:members:1', 'الرتب ▶'));
  } else if (section === 'members') {
    rows.push(roleSelect('dg:role:members:member', 'رتبة العضوية'), roleSelect('dg:role:members:verification', 'رتبة التحقق'));
    buttons.push(button('dg:page:members:0', '◀ القنوات'));
  } else if (section === 'voice' && page === 0) {
    rows.push(channelSelect('dg:channel:voice:afk', 'قناة AFK', ChannelType.GuildVoice),
      roleSelect('dg:role:voice:exempt', 'رتب مستثناة من النقل', 0, 25));
    buttons.push(button('dg:voice_timeout', 'مدة البقاء في القناة'), button('dg:page:voice:1', 'قيود القنوات ▶'));
  } else if (section === 'voice') {
    rows.push(channelSelect('dg:channel:voice:restricted', 'اختر قناة لضبط رتبها وحد أعضائها', ChannelType.GuildVoice));
    buttons.push(button('dg:page:voice:0', '◀ رجوع'));
  } else if (section === 'tickets') {
    rows.push(channelSelect('dg:channel:tickets:panel', 'قناة لوحة التذاكر', ChannelType.GuildText),
      channelSelect('dg:channel:tickets:category', 'فئة قنوات التذاكر', ChannelType.GuildCategory),
      roleSelect('dg:role:tickets:support', 'رتبة موظفي الدعم'));
  } else if (section === 'stats') {
    rows.push(channelSelect('dg:channel:stats:total', 'قناة إجمالي الأعضاء', ChannelType.GuildVoice),
      channelSelect('dg:channel:stats:human', 'قناة الأعضاء الحقيقيين', ChannelType.GuildVoice),
      channelSelect('dg:channel:stats:bots', 'قناة البوتات', ChannelType.GuildVoice));
  }
  if (SCHEMAS[section]) buttons.push(button(`dg:config_modal:${section}`, 'إعدادات متقدمة'));
  buttons.push(button('dg:home', 'القائمة الرئيسية'));
  rows.push(row(...buttons));
  const keys = Object.entries(SCHEMAS[section] || {}).map(([key, rule]) => `\`${key}\`: ${rule.hint}`).join('\n');
  return { embeds: [embed(`إعدادات ${config.title}`, `${config.text}${keys ? `\n\n**الإعدادات المتقدمة:**\n${keys}` : ''}`, 0x5865F2)], components: rows };
}

function renderVoiceChannel(channelId) {
  return {
    embeds: [embed('قيود القناة الصوتية', `القناة: <#${channelId}>\nاختر الرتب المسموح لها (إلغاء الاختيار يزيل القيد)، أو اضبط حد الأعضاء (0 يزيل الحد).`, 0x5865F2)],
    components: [
      roleSelect(`dg:role:voice:restricted:${channelId}`, 'الرتب المسموح لها', 0, 25),
      row(button(`dg:voice_limit:${channelId}`, 'حد أعضاء القناة'), button('dg:page:voice:0', '◀ رجوع'))
    ]
  };
}

function isAdmin(i) {
  return i.memberPermissions?.has(PermissionFlagsBits.ManageGuild) || i.memberPermissions?.has(PermissionFlagsBits.Administrator);
}

function denied(i, section) {
  if (!isAdmin(i)) return 'تحتاج إلى صلاحية إدارة الخادم.';
  if (PROTECTED.has(section) && !canManageProtection(i)) return 'تغيير إعدادات الحماية متاح لمالك الخادم والموثوقين فقط.';
  return null;
}

const done = (i, content) => i.reply({ content, ephemeral: true });

async function handleSelect(i) {
  const parts = i.customId.split(':');
  const [, kind] = parts;
  if (kind === 'section') {
    if (!isAdmin(i)) return replyError(i, 'تحتاج إلى صلاحية إدارة الخادم.');
    return i.update(renderSection(i.values[0]));
  }
  const section = parts[2];
  const purpose = parts[3] || '';
  const problem = denied(i, section);
  if (problem) return replyError(i, problem);
  if (kind === 'toggle') {
    setConfig(i.guildId, section, 'enabled', i.values[0] === 'enable');
    return done(i, `تم ${i.values[0] === 'enable' ? 'تفعيل' : 'تعطيل'} قسم ${sectionConfig(section).title}.`);
  }
  if (kind === 'channel') {
    const id = i.values[0];
    if (section === 'stats') {
      const ids = getConfig(i.guildId, 'stats', 'channel_ids', {});
      ids[purpose] = id;
      setConfig(i.guildId, 'stats', 'channel_ids', ids);
      return done(i, 'تم حفظ قناة الإحصاءات.');
    }
    if (section === 'voice' && purpose === 'restricted') return i.update(renderVoiceChannel(id));
    setConfig(i.guildId, section, configKey(section, purpose), id);
    return done(i, 'تم حفظ إعداد القناة.');
  }
  if (kind === 'role') {
    if (section === 'voice' && purpose === 'exempt') {
      setConfig(i.guildId, 'voice', 'exempt_role_ids', i.values);
      return done(i, 'تم حفظ الرتب المستثناة.');
    }
    if (section === 'voice' && purpose === 'restricted') {
      const restrictions = getConfig(i.guildId, 'voice', 'restricted_channels', {});
      if (i.values.length) restrictions[parts[4]] = i.values; else delete restrictions[parts[4]];
      setConfig(i.guildId, 'voice', 'restricted_channels', restrictions);
      return done(i, i.values.length ? 'تم حفظ الرتب المسموح لها بالقناة.' : 'تمت إزالة قيد الرتب عن القناة.');
    }
    const keys = { 'members:member': 'member_role_id', 'members:verification': 'verification_role_id', 'tickets:support': 'staff_role_id' };
    const key = keys[`${section}:${purpose}`];
    if (!key) return replyError(i, 'إعداد غير معروف.');
    if (section === 'members') {
      const issue = assignableRoleProblem(i.guild.roles.cache.get(i.values[0]), i.guild, i.member);
      if (issue) return replyError(i, issue);
    }
    setConfig(i.guildId, section, key, i.values[0]);
    return done(i, 'تم حفظ إعداد الرتبة.');
  }
  return replyError(i, 'اختيار غير معروف.');
}

async function handleDashboardButton(i, action, parts) {
  const section = action === 'voice_limit' || action === 'voice_timeout' ? 'voice' : parts[0];
  const problem = action === 'home' ? (isAdmin(i) ? null : 'تحتاج إلى صلاحية إدارة الخادم.') : denied(i, section);
  if (problem) return replyError(i, problem);
  if (action === 'home') return i.update(mainMenu());
  if (action === 'page') return i.update(renderSection(section, Number(parts[1]) || 0));
  let modal;
  let input;
  if (action === 'config_modal') {
    const current = { ...getConfig(i.guildId, section, 'settings', {}) };
    if (section === 'levels') {
      const rewards = db.prepare('SELECT level,role_id FROM xp_rewards WHERE guild_id=?').all(i.guildId);
      if (rewards.length) current.rewards = Object.fromEntries(rewards.map(item => [item.level, item.role_id]));
    }
    modal = new ModalBuilder().setCustomId(`dg:modal:${section}`).setTitle(`إعدادات ${sectionConfig(section).title}`.slice(0, 45));
    input = new TextInputBuilder().setCustomId('settings_json').setLabel('الإعدادات بصيغة JSON').setStyle(TextInputStyle.Paragraph)
      .setRequired(true).setMaxLength(4000).setValue(JSON.stringify(current, null, 1).slice(0, 4000));
  } else {
    const isLimit = action === 'voice_limit';
    modal = new ModalBuilder().setCustomId(isLimit ? `dg:modal:voice_limit:${parts[0]}` : 'dg:modal:voice_timeout')
      .setTitle(isLimit ? 'حد أعضاء القناة الصوتية' : 'مدة البقاء في القناة الصوتية');
    input = new TextInputBuilder().setCustomId('amount').setLabel(isLimit ? 'الحد الأقصى (0 بلا حد، حتى 99)' : 'المدة بالدقائق (1-1440)')
      .setStyle(TextInputStyle.Short).setRequired(true).setMinLength(1).setMaxLength(4);
  }
  modal.addComponents(row(input));
  return i.showModal(modal);
}

function validateSettings(section, settings) {
  const schema = SCHEMAS[section];
  if (!schema) return 'هذا القسم لا يقبل إعدادات متقدمة.';
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return 'يجب إدخال كائن إعدادات صالح.';
  for (const [key, value] of Object.entries(settings)) {
    if (key === 'enabled' && typeof value === 'boolean') continue;
    if (!Object.hasOwn(schema, key)) return `مفتاح غير معروف: ${key}`;
    if (!schema[key].check(value)) return `قيمة غير صالحة للمفتاح ${key}. المطلوب: ${schema[key].hint}`;
  }
  return null;
}

async function handleModal(i) {
  const [, , section, channelId] = i.customId.split(':');
  const problem = denied(i, section.startsWith('voice_') ? 'voice' : section);
  if (problem) return replyError(i, problem);
  if (section === 'voice_limit' || section === 'voice_timeout') {
    const raw = i.fields.getTextInputValue('amount').trim();
    const amount = Number(raw);
    const [min, max] = section === 'voice_limit' ? [0, 99] : [1, 1440];
    if (!raw || !Number.isInteger(amount) || amount < min || amount > max) return replyError(i, `أدخل عددًا صحيحًا من ${min} إلى ${max}.`);
    if (section === 'voice_timeout') {
      setConfig(i.guildId, 'voice', 'voice_timeout_ms', amount * 60000);
      return done(i, 'تم حفظ مدة البقاء في القناة الصوتية.');
    }
    const limits = getConfig(i.guildId, 'voice', 'channel_limits', {});
    if (amount) limits[channelId] = amount; else delete limits[channelId];
    setConfig(i.guildId, 'voice', 'channel_limits', limits);
    return done(i, amount ? 'تم حفظ الحد الأقصى لأعضاء القناة.' : 'تمت إزالة حد القناة.');
  }
  let settings;
  try { settings = JSON.parse(i.fields.getTextInputValue('settings_json')); }
  catch { return replyError(i, 'صيغة JSON غير صالحة. استخدم كائنًا مثل: {"enabled":true}'); }
  const invalid = validateSettings(section, settings);
  if (invalid) return replyError(i, invalid);
  if (settings.rewards) {
    for (const roleId of Object.values(settings.rewards)) {
      const issue = assignableRoleProblem(i.guild.roles.cache.get(String(roleId)), i.guild, i.member);
      if (issue) return replyError(i, issue);
    }
    db.prepare('DELETE FROM xp_rewards WHERE guild_id=?').run(i.guildId);
    for (const [level, roleId] of Object.entries(settings.rewards)) {
      db.prepare('INSERT INTO xp_rewards (guild_id,level,role_id) VALUES (?,?,?)').run(i.guildId, Number(level), String(roleId));
    }
    delete settings.rewards;
  }
  // المفتاح المحذوف من JSON يعود إلى قيمته الافتراضية.
  for (const key of Object.keys(getConfig(i.guildId, section, 'settings', {}) || {})) {
    if (key !== 'enabled' && !Object.hasOwn(settings, key)) db.prepare('DELETE FROM guild_config WHERE guild_id=? AND section=? AND key=?').run(i.guildId, section, key);
  }
  setConfig(i.guildId, section, 'settings', settings);
  // المفاتيح المباشرة لها أولوية، فتُحدَّث لتطابق ما أدخله المستخدم.
  for (const [key, value] of Object.entries(settings)) setConfig(i.guildId, section, key, value);
  return i.reply({ embeds: [embed(`${AR.ok} تم حفظ الإعدادات`, `حُفظت إعدادات قسم ${sectionConfig(section).title} بنجاح.`, 0x57F287)], ephemeral: true });
}

module.exports = { SECTIONS, sectionConfig, mainMenu, renderSection, renderVoiceChannel, validateSettings, handleSelect, handleModal, handleDashboardButton };
