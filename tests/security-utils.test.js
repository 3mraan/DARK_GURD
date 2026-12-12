'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  detectsThreshold,
  calculateLevel,
  getEscalation,
  selectWinners,
  canUseTicketStaff,
  VoiceTimeoutTracker
} = require('../src/security-utils');
const { isAuditEntryUsable, findMatchingAuditEntry } = require('../src/audit-utils');
const { canExecuteCustomCommand, getMessageProcessingPlan } = require('../src/message-utils');
const { fetchAllMessages } = require('../src/transcript');
const { Collection, Events, AuditLogEvent } = require('discord.js');

const auditTestDb = require('node:path').join(require('node:os').tmpdir(), 'dark-guard-security-utils.sqlite');
process.env.DATABASE_PATH = auditTestDb;
const antiNukeHandlers = require('../src/events/antiNuke');

test('يكتشف إغراق الرسائل والتكرار حسب العتبة والنافذة', () => {
  const now = 10000;
  assert.equal(detectsThreshold([9500, 9800, 9900, 9950, 9999, 9999], now, 1000, 4), true);
  assert.equal(detectsThreshold([1000, 2000], now, 1000, 2), false);
});

test('يحسب مستوى XP وتصعيد الإنذارات أعلى عتبة قابلة للتطبيق', () => {
  assert.equal(calculateLevel(0), 0);
  assert.equal(calculateLevel(100), 1);
  assert.equal(calculateLevel(400), 2);
  assert.deepEqual(getEscalation(5, [
    {count: 3, action: 'timeout'},
    {count: 5, action: 'kick'}
  ]), {count: 5, action: 'kick'});
  assert.equal(getEscalation(2, [{count: 3, action: 'timeout'}]), null);
});

test('يختار فائزين مختلفين ويمنع استبعاد أي مشارك متكرر', () => {
  const winners = selectWinners(['a', 'b', 'c', 'c', 'd'], 3, ['d']);
  assert.equal(winners.length, 3);
  assert.equal(new Set(winners).size, 3);
  assert.equal(winners.includes('d'), false);
});

test('يتحقق من صلاحية موظف التذكرة دون منحها للمالك للعرض فقط', () => {
  const member = { id: 'staff', permissions: { has: flag => flag === '32' }, roles: { cache: { has: () => false } } };
  assert.equal(canUseTicketStaff(member, {ownerId: 'owner'}, 'support'), true);
  assert.equal(canUseTicketStaff({id: 'owner', permissions: {has: () => false}, roles: {cache: {has: () => false}}}, {ownerId: 'owner'}, 'support'), true);
});

test('يرفض إدخالات التدقيق القديمة أو المتكررة أو غير المطابقة للهدف والمنفذ', () => {
  const now = 50000;
  const valid = {id: 'a', targetId: 'channel', createdTimestamp: 40000, executor: {id: 'user'}};
  const options={now,targetId:'channel',botId:'bot',processedIds:new Set(),maxAgeMs:20000};
  assert.equal(isAuditEntryUsable(valid, options), true);
  assert.equal(isAuditEntryUsable(valid, {...options,targetId:'other'}), false);
  assert.equal(isAuditEntryUsable({...valid,targetId:null}, options), false);
  assert.equal(isAuditEntryUsable(valid, {...options,botId:'user'}), false);
  assert.equal(isAuditEntryUsable(valid, {...options,processedIds:new Set(['a'])}), false);
  assert.equal(isAuditEntryUsable(valid, {...options,now:now+30000}), false);
  assert.equal(isAuditEntryUsable({...valid,createdTimestamp:now+1}, options), false);
  assert.equal(findMatchingAuditEntry([valid,{...valid,id:'stale',createdTimestamp:now-30000}],options).id,'a');
  assert.equal(findMatchingAuditEntry([{...valid,id:'missing-target',targetId:null}],options),null);
});

test('تطابق webhooksUpdate مع سجل إنشاء أو تعديل Webhook للقناة نفسها فقط', () => {
  const now=100000;
  const entry={id:'webhook-audit',targetId:'webhook-id',createdTimestamp:now-1000,executor:{id:'moderator'},extra:{channel:{id:'channel-a'}}};
  assert.equal(isAuditEntryUsable(entry,{now,channelId:'channel-a',botId:'bot',processedIds:new Set()}),true);
  assert.equal(isAuditEntryUsable(entry,{now,channelId:'channel-b',botId:'bot',processedIds:new Set()}),false);
  const updated={...entry,id:'updated',extra:null,changes:[{key:'channel_id',newValue:'channel-a'}]};
  assert.equal(findMatchingAuditEntry([updated],{now,channelId:'channel-a',botId:'bot',processedIds:new Set()}),updated);
  assert.equal(findMatchingAuditEntry([updated],{now,channelId:'channel-b',botId:'bot',processedIds:new Set()}),null);
  assert.equal(Events.WebhooksUpdate,'webhooksUpdate');
  assert.equal(AuditLogEvent.WebhookCreate,50);
  assert.equal(AuditLogEvent.WebhookUpdate,51);
  assert.equal(antiNukeHandlers.some(handler=>handler.name===Events.WebhooksUpdate),true);
  assert.equal(antiNukeHandlers.some(handler=>handler.name==='webhookCreate'||handler.name==='webhookUpdate'),false);
});

test('لا يعطل إيقاف نظام الأمان معالجة الأوامر المخصصة أو XP', () => {
  const plan=getMessageProcessingPlan(false,false,false);
  assert.equal(plan.runSecurity,false);
  assert.equal(plan.runCustomCommand,true);
  assert.equal(plan.runXp,true);
  const permissions={has:flag=>String(flag)==='32'};
  const member={permissions};
  assert.equal(canExecuteCustomCommand(member,false,'manage_guild'),true);
  assert.equal(canExecuteCustomCommand({permissions:{has:()=>false}},true,'manage_guild'),true);
  assert.equal(canExecuteCustomCommand({permissions:{has:()=>false}},false,'manage_guild'),false);
});

test('يعيد مؤقت مدة القناة عند الانتقال ويلغيه عند المغادرة', () => {
  const tracker = new VoiceTimeoutTracker(50000);
  tracker.reset('g1', 'u1', () => {});
  assert.equal(tracker.has('g1', 'u1'), true);
  const original=tracker.timers.get('g1:u1');
  tracker.reset('g1','u1',()=>{},60000);
  assert.equal(tracker.has('g1','u1'),true);
  assert.notEqual(tracker.timers.get('g1:u1'),original);
  tracker.cancel('g1', 'u1');
  assert.equal(tracker.has('g1', 'u1'), false);
});

test('يجلب سجل التذكرة على صفحات تتجاوز حد Discord البالغ 100 رسالة', async () => {
  const all=Array.from({length:237},(_,index)=>({id:String(index+1).padStart(4,'0'),createdAt:new Date(index),author:{tag:`user-${index}`},content:`message-${index}`,attachments:new Map()}));
  const channel={messages:{async fetch({limit,before}){
    const end=before?all.findIndex(message=>message.id===before):all.length;
    const start=Math.max(0,end-limit);
    const page=all.slice(start,end).reverse();
    return new Collection(page.map(message=>[message.id,message]));
  }}};
  const messages=await fetchAllMessages(channel);
  assert.equal(messages.length,237);
  assert.equal(messages[0].id,'0001');
  assert.equal(messages.at(-1).id,'0237');
});
