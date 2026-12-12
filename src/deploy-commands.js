'use strict';
require('dotenv').config();
const { REST, Routes } = require('discord.js');

const commands = [
  { name: 'config', description: 'فتح لوحة إعداد DARK GUARD', dm_permission: false },
  { name: 'ban', description: 'حظر عضو', dm_permission: false, default_member_permissions: '4', options: [{ name: 'member', description: 'العضو المراد حظره', type: 6, required: true }, { name: 'reason', description: 'سبب الحظر', type: 3, required: false }, { name: 'delete_days', description: 'حذف رسائل الأيام السابقة (0-7)', type: 4, required: false, min_value: 0, max_value: 7 }] },
  { name: 'unban', description: 'إلغاء حظر مستخدم', dm_permission: false, default_member_permissions: '4', options: [{ name: 'user_id', description: 'معرّف المستخدم', type: 3, required: true }, { name: 'reason', description: 'سبب إلغاء الحظر', type: 3, required: false }] },
  { name: 'kick', description: 'طرد عضو', dm_permission: false, default_member_permissions: '2', options: [{ name: 'member', description: 'العضو المراد طرده', type: 6, required: true }, { name: 'reason', description: 'سبب الطرد', type: 3, required: false }] },
  { name: 'timeout', description: 'إيقاف عضو مؤقتًا', dm_permission: false, default_member_permissions: '1099511627776', options: [{ name: 'member', description: 'العضو المستهدف', type: 6, required: true }, { name: 'minutes', description: 'مدة الإيقاف بالدقائق', type: 4, required: true, min_value: 1, max_value: 40320 }, { name: 'reason', description: 'السبب', type: 3, required: false }] },
  { name: 'untimeout', description: 'إلغاء إيقاف عضو', dm_permission: false, default_member_permissions: '1099511627776', options: [{ name: 'member', description: 'العضو المستهدف', type: 6, required: true }] },
  { name: 'warn', description: 'إعطاء إنذار عضو', dm_permission: false, default_member_permissions: '1099511627776', options: [{ name: 'member', description: 'العضو المستهدف', type: 6, required: true }, { name: 'reason', description: 'سبب الإنذار', type: 3, required: true }] },
  { name: 'warnings', description: 'عرض إنذارات عضو', dm_permission: false, options: [{ name: 'member', description: 'العضو المستهدف', type: 6, required: true }] },
  { name: 'clear', description: 'حذف عدد من الرسائل', dm_permission: false, default_member_permissions: '8192', options: [{ name: 'amount', description: 'عدد الرسائل (1-100)', type: 4, required: true, min_value: 1, max_value: 100 }] },
  { name: 'lock', description: 'قفل قناة نصية', dm_permission: false, default_member_permissions: '16', options: [{ name: 'channel', description: 'القناة المراد قفلها', type: 7, channel_types: [0, 5], required: false }] },
  { name: 'unlock', description: 'فتح قناة نصية', dm_permission: false, default_member_permissions: '16', options: [{ name: 'channel', description: 'القناة المراد فتحها', type: 7, channel_types: [0, 5], required: false }] },
  { name: 'slowmode', description: 'تعديل الوضع البطيء لقناة', dm_permission: false, default_member_permissions: '16', options: [{ name: 'seconds', description: 'الثواني (0-21600)', type: 4, required: true, min_value: 0, max_value: 21600 }, { name: 'channel', description: 'القناة', type: 7, required: false }] },
  { name: 'verify', description: 'إظهار زر التحقق أو إرسال رسالة التحقق', dm_permission: false },
  { name: 'member', description: 'عرض معلومات عضو', dm_permission: false, options: [{ name: 'member', description: 'العضو المراد عرضه', type: 6, required: false }] },
  { name: 'rank', description: 'عرض مستواك ونقاطك', dm_permission: false, options: [{ name: 'member', description: 'عضو آخر', type: 6, required: false }] },
  { name: 'leaderboard', description: 'عرض قائمة المتصدرين', dm_permission: false },
  { name: 'ticket', description: 'إرسال لوحة التذاكر', dm_permission: false, default_member_permissions: '32' },
  { name: 'giveaway', description: 'إدارة وسحب الجوائز', dm_permission: false, default_member_permissions: '32', options: [{ name: 'duration', description: 'المدة بالدقائق', type: 4, required: true, min_value: 1, max_value: 43200 }, { name: 'winners', description: 'عدد الفائزين', type: 4, required: true, min_value: 1, max_value: 20 }, { name: 'prize', description: 'اسم الجائزة', type: 3, required: true }, { name: 'role', description: 'رتبة مطلوبة للمشاركة', type: 8, required: false }, { name: 'channel', description: 'قناة الجوائز', type: 7, channel_types: [0, 5], required: false }] },
  { name: 'reroll', description: 'إعادة سحب فائز في مسابقة', dm_permission: false, default_member_permissions: '32', options: [{ name: 'message_id', description: 'معرّف رسالة المسابقة', type: 3, required: true }] },
  { name: 'stats', description: 'إنشاء أو تحديث إحصاءات الخادم', dm_permission: false, default_member_permissions: '32' },
  { name: 'custom', description: 'إدارة الأوامر المخصصة', dm_permission: false, default_member_permissions: '32', options: [{ name: 'action', description: 'الإجراء', type: 3, required: true, choices: [{ name: 'إنشاء', value: 'create' }, { name: 'تعديل', value: 'edit' }, { name: 'حذف', value: 'delete' }, { name: 'عرض', value: 'list' }] }, { name: 'name', description: 'اسم الأمر بالعربية', type: 3, required: false }, { name: 'response', description: 'الرد العربي', type: 3, required: false }, { name: 'permission', description: 'صلاحية استخدام الرد', type: 3, required: false, choices: [{ name: 'الجميع', value: 'everyone' }, { name: 'إدارة الخادم', value: 'manage_guild' }] }] },
  { name: 'trust', description: 'إدارة المستخدمين والرتب الموثوقة', dm_permission: false, default_member_permissions: '32', options: [{ name: 'action', description: 'الإجراء', type: 3, required: true, choices: [{ name: 'إضافة مستخدم', value: 'user-add' }, { name: 'إضافة رتبة', value: 'role-add' }, { name: 'إزالة مستخدم', value: 'user-remove' }, { name: 'إزالة رتبة', value: 'role-remove' }] }, { name: 'target', description: 'المستخدم أو الرتبة المستهدف', type: 6, required: false }, { name: 'role', description: 'الرتبة المستهدفة', type: 8, required: false }] },
  { name: 'restorelockdown', description: 'استعادة صلاحيات القنوات بعد قفل الطوارئ', dm_permission: false, default_member_permissions: '32' }
];

async function main() {
  if (!process.env.DISCORD_TOKEN) throw new Error('DISCORD_TOKEN غير موجود');
  if (!process.env.CLIENT_ID) throw new Error('CLIENT_ID غير موجود');
  const rest = new REST({ version: '14' }).setToken(process.env.DISCORD_TOKEN);
  if (process.env.GUILD_ID) {
    await rest.put(Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID), { body: commands });
    console.log(`تم تسجيل ${commands.length} أمرًا في الخادم التجريبي.`);
  } else {
    await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: commands });
    console.log(`تم تسجيل ${commands.length} أمرًا عالميًا.`);
  }
}
if (require.main === module) main().catch(error => { console.error('فشل تسجيل الأوامر:', error); process.exit(1); });

module.exports = { commands, main };