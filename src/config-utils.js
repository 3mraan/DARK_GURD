'use strict';
const { getConfig } = require('./database');

const CONFIG_KEYS = Object.freeze({
  members: Object.freeze({
    welcome: 'welcome_channel_id',
    goodbye: 'goodbye_channel_id',
    verification: 'verification_channel_id',
    panel: 'panel_channel_id',
    member: 'member_role_id',
    verification_role: 'verification_role_id',
    welcome_message: 'welcome_message',
    goodbye_message: 'goodbye_message'
  }),
  tickets: Object.freeze({ panel: 'panel_channel_id', category: 'category_id', support: 'staff_role_id' }),
  voice: Object.freeze({ afk: 'afk_channel_id', restricted: 'selected_restricted_channel_id', limit: 'selected_limit_channel_id' })
});

function configKey(section, purpose) {
  return CONFIG_KEYS[section]?.[purpose] || `${section}_${purpose}_id`;
}

function getSystemSetting(guildId, section, key, fallback = null) {
  const sentinel='__DARK_GUARD_UNDEFINED_SETTING__';
  const direct = getConfig(guildId, section, key, sentinel);
  if (direct !== sentinel) return direct;
  const settings = getConfig(guildId, section, 'settings', {});
  if (settings && typeof settings === 'object' && Object.hasOwn(settings, key)) return settings[key];
  return fallback;
}

// قيمة رقمية صالحة ضمن الحدود، وإلا القيمة الافتراضية.
function toNumber(value, fallback, min = 0, max = Number.MAX_SAFE_INTEGER) {
  const number = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(number)) return fallback;
  return number < min || number > max ? fallback : number;
}

module.exports = { CONFIG_KEYS, configKey, getSystemSetting, toNumber };
