'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const testDb=path.join(require('node:os').tmpdir(),'dark-guard-database-test.sqlite');
fs.rmSync(testDb,{force:true}); fs.rmSync(testDb+'-wal',{force:true}); fs.rmSync(testDb+'-shm',{force:true});
process.env.DATABASE_PATH=testDb;
const { db,getConfig,setConfig,addWarning,getWarnings,clearWarnings } = require('../src/database');
const { configKey, getSystemSetting } = require('../src/config-utils');

test('يطبق مخطط SQLite ويخزن إعدادات الخادم',()=>{
  setConfig('guild-a','security','enabled',true);
  setConfig('guild-a','security','settings',{spam_threshold:5,allowed_domains:['discord.com']});
  assert.equal(getConfig('guild-a','security','enabled'),true);
  assert.deepEqual(getConfig('guild-a','security','settings'),{spam_threshold:5,allowed_domains:['discord.com']});
});

test('تتطابق مفاتيح لوحة الإعدادات مع مفاتيح الأنظمة ورسائل الترحيب والوداع',()=>{
  assert.equal(configKey('members','welcome'),'welcome_channel_id');
  assert.equal(configKey('members','goodbye'),'goodbye_channel_id');
  assert.equal(configKey('members','verification'),'verification_channel_id');
  assert.equal(configKey('tickets','panel'),'panel_channel_id');
  assert.equal(configKey('voice','afk'),'afk_channel_id');
  assert.equal(configKey('voice','restricted'),'selected_restricted_channel_id');
  assert.equal(configKey('voice','limit'),'selected_limit_channel_id');

  setConfig('guild-a','members','welcome_channel_id','welcome-channel');
  setConfig('guild-a','members','goodbye_channel_id','goodbye-channel');
  setConfig('guild-a','members','settings',{welcome_message:'أهلًا {user} في {guild}',goodbye_message:'وداعًا {user} من {guild}'});
  assert.equal(getSystemSetting('guild-a','members','welcome_channel_id'),'welcome-channel');
  assert.equal(getSystemSetting('guild-a','members','goodbye_channel_id'),'goodbye-channel');
  assert.equal(getSystemSetting('guild-a','members','welcome_message'),'أهلًا {user} في {guild}');
  assert.equal(getSystemSetting('guild-a','members','goodbye_message'),'وداعًا {user} من {guild}');
  setConfig('guild-a','voice','enabled',false);
  setConfig('guild-a','voice','settings',{enabled:true,voice_timeout_ms:600000});
  setConfig('guild-a','voice','voice_timeout_ms',300000);
  assert.equal(getSystemSetting('guild-a','voice','enabled',true),false);
  assert.equal(getSystemSetting('guild-a','voice','voice_timeout_ms'),300000);
});

test('يحفظ الإنذارات ويزيلها بشكل دائم',()=>{
  clearWarnings('guild-a','user-a');
  addWarning('guild-a','user-a','moderator-a','تكرار الإشارات');
  addWarning('guild-a','user-a','moderator-a','دخول غير معتاد');
  assert.equal(getWarnings('guild-a','user-a').length,2);
  assert.equal(clearWarnings('guild-a','user-a'),2);
  assert.equal(getWarnings('guild-a','user-a').length,0);
});

test('يحفظ خبرة العضو والمكافآت والمسابقات والأوامر المخصصة',()=>{
  db.prepare(`INSERT INTO xp_users (guild_id,user_id,xp,level,last_xp_at) VALUES (?,?,?,?,?)
    ON CONFLICT(guild_id,user_id) DO UPDATE SET xp=excluded.xp,level=excluded.level,last_xp_at=excluded.last_xp_at`).run('guild-a','user-a',150,3,12345);
  db.prepare('INSERT OR REPLACE INTO xp_rewards (guild_id,level,role_id) VALUES (?,?,?)').run('guild-a',3,'role-a');
  db.prepare('INSERT OR REPLACE INTO giveaways (message_id,guild_id,channel_id,host_id,prize,winner_count,ends_at,participants) VALUES (?,?,?,?,?,?,?,?)').run('give-a','guild-a','channel-a','host-a','نقطة',1,99999,'[]');
  db.prepare('INSERT OR REPLACE INTO custom_commands (guild_id,name,response,permission,created_by,updated_at) VALUES (?,?,?,?,?,?)').run('guild-a','مرحبا','أهلًا بك','everyone','host-a',12345);
  assert.equal(db.prepare('SELECT xp FROM xp_users WHERE guild_id=? AND user_id=?').get('guild-a','user-a').xp,150);
  assert.equal(db.prepare('SELECT role_id FROM xp_rewards WHERE guild_id=? AND level=?').get('guild-a',3).role_id,'role-a');
  assert.equal(db.prepare('SELECT prize FROM giveaways WHERE message_id=?').get('give-a').prize,'نقطة');
  assert.equal(db.prepare('SELECT response FROM custom_commands WHERE guild_id=? AND name=?').get('guild-a','مرحبا').response,'أهلًا بك');
});

test('ينشئ الجداول الأساسية ويعمل الاستعلام المجمع',()=>{
  const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  for(const required of ['guild_config','trusted_entities','warnings','xp_users','xp_rewards','tickets','giveaways','custom_commands','security_actions','processed_audit_entries','lockdown_snapshots']) assert.ok(tables.some(row=>row.name===required),`جدول مفقود: ${required}`);
});
