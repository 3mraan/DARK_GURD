'use strict';
const { getSystemSetting } = require('./config-utils');
const { getEscalation } = require('./security-utils');

const DEFAULT_THRESHOLDS = [{ count: 3, action: 'timeout', minutes: 60 }, { count: 5, action: 'kick' }];

async function escalate(member, warningCount) {
  const stored = getSystemSetting(member.guild.id, 'moderation', 'thresholds', DEFAULT_THRESHOLDS);
  const rule = getEscalation(warningCount, Array.isArray(stored) ? stored : DEFAULT_THRESHOLDS);
  if (!rule) return '';
  const reason = `تصعيد الإنذارات: عتبة ${rule.count}`;
  try {
    if (rule.action === 'timeout' && member.moderatable) {
      await member.timeout(Math.min(Number(rule.minutes) || 60, 40320) * 60000, reason);
      return `تم تطبيق إيقاف مؤقت بسبب بلوغ عتبة ${rule.count}`;
    }
    if (rule.action === 'kick' && member.kickable) {
      await member.kick(reason);
      return `تم طرد العضو بسبب بلوغ عتبة ${rule.count}`;
    }
    if (rule.action === 'ban' && member.bannable) {
      await member.ban({ reason });
      return `تم حظر العضو بسبب بلوغ عتبة ${rule.count}`;
    }
    return 'تحققت العتبة لكن رتبة البوت أو صلاحياته تمنع تنفيذ العقوبة.';
  } catch (error) {
    console.error('تعذر تصعيد عقوبة الإنذار:', error.message);
    return 'تحققت العتبة وفشل تنفيذ العقوبة بسبب صلاحيات دسكورد أو التراتب.';
  }
}

module.exports = { escalate, DEFAULT_THRESHOLDS };
