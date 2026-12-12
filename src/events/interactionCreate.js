'use strict';

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits, ChannelType, AttachmentBuilder, OverwriteType } = require('discord.js');
const fs = require('node:fs');
const path = require('node:path');
const { db, getConfig, setConfig, isTrusted, addWarning, getWarnings } = require('../database');
const { embed, AR, canManage, replyError, arabicTime } = require('../utils');
const { selectWinners, canUseTicketStaff } = require('../security-utils');
const { getSystemSetting, toNumber } = require('../config-utils');
const { fetchAllMessages, renderTranscript } = require('../transcript');
const { addSafeRole, canManageProtection } = require('../permissions');
const { restoreLockdown } = require('../lockdown');
const { escalate } = require('../moderation');
const { eligibleParticipants } = require('../giveaways');
const { LABELS, countMembers } = require('../stats');
const dashboard = require('../dashboard');
const { sectionConfig } = dashboard;

const openingTickets = new Set();
const moderatorActions = new Map();

// يمنع مشرفًا غير موثوق من الحظر أو الطرد الجماعي عبر أوامر البوت.
function overModerationLimit(i) {
  if(canManageProtection(i)) return false;
  const key=`${i.guildId}:${i.user.id}`, now=Date.now();
  const limit=toNumber(getSystemSetting(i.guildId,'moderation','command_limit'),5,1,1000);
  const list=(moderatorActions.get(key)||[]).filter(time=>now-time<60000);
  if(list.length>=limit) return true;
  list.push(now); moderatorActions.set(key,list);
  return false;
}
const LIMIT_TEXT='بلغت الحد الأقصى لعمليات الحظر والطرد خلال دقيقة.';

function adminOnly(interaction) {
  return interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) || interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
}

async function execute(interaction) {
  if (!interaction.inGuild()) return replyError(interaction, 'هذا الأمر متاح داخل الخوادم فقط.');

  if (interaction.isChatInputCommand()) return handleCommand(interaction);
  if (interaction.isButton()) return handleButton(interaction);
  if (interaction.isStringSelectMenu() || interaction.isChannelSelectMenu() || interaction.isRoleSelectMenu()) return guarded(interaction, dashboard.handleSelect);
  if (interaction.isModalSubmit()) return guarded(interaction, dashboard.handleModal);
}

async function guarded(i, handler) {
  try { await handler(i); }
  catch(error){ console.error('خطأ تفاعل:',error); await replyError(i,'تعذر تنفيذ الإجراء.').catch(()=>{}); }
}

async function handleCommand(i) {
  try {
    const sectionByCommand={
      ban:'moderation',unban:'moderation',kick:'moderation',timeout:'moderation',untimeout:'moderation',warn:'moderation',warnings:'moderation',clear:'moderation',lock:'moderation',unlock:'moderation',slowmode:'moderation',
      ticket:'tickets',giveaway:'giveaways',reroll:'giveaways',stats:'stats',custom:'custom'
    };
    const commandSection=sectionByCommand[i.commandName];
    if(commandSection&&!getSystemSetting(i.guildId,commandSection,'enabled',true)) return replyError(i,`نظام ${sectionConfig(commandSection).title} معطّل من لوحة الإعدادات.`);
    switch (i.commandName) {
      case 'config': {
        if (!adminOnly(i)) return replyError(i, 'تحتاج إلى صلاحية إدارة الخادم.');
        await i.reply({ ...dashboard.mainMenu(), ephemeral:true });
        break;
      }
      case 'ban': {
        if (!i.memberPermissions.has(PermissionFlagsBits.BanMembers)) return replyError(i,'ليست لديك صلاحية حظر الأعضاء.');
        const member=i.options.getMember('member'); const reason=i.options.getString('reason')||'لا يوجد سبب محدد';
        if (!member) return replyError(i,'تعذر العثور على العضو.');
        if (!canManage(member,i.member)) return replyError(i,'لا يمكنك حظر عضو أعلى رتبةً منك أو مالك الخادم.');
        if (!member.bannable) return replyError(i,'رتبة البوت أو صلاحياته لا تسمح بحظر هذا العضو.');
        if (overModerationLimit(i)) return replyError(i,LIMIT_TEXT);
        await i.deferReply(); await member.ban({deleteMessageSeconds:(i.options.getInteger('delete_days')||0)*86400,reason});
        await i.editReply({embeds:[embed(`${AR.ok} تم الحظر`,`تم حظر **${member.user.tag}**.\nالسبب: ${reason}`,0x57F287)]});
        break;
      }
      case 'unban': {
        if (!i.memberPermissions.has(PermissionFlagsBits.BanMembers)) return replyError(i,'ليست لديك صلاحية إلغاء الحظر.');
        const id=i.options.getString('user_id'); await i.deferReply(); await i.guild.members.unban(id,i.options.getString('reason')||'طلب إلغاء الحظر');
        await i.editReply({embeds:[embed(`${AR.ok} تم إلغاء الحظر`,`تم إلغاء حظر المعرّف \`${id}\`.` ,0x57F287)]});
        break;
      }
      case 'kick': {
        if (!i.memberPermissions.has(PermissionFlagsBits.KickMembers)) return replyError(i,'ليست لديك صلاحية طرد الأعضاء.');
        const member=i.options.getMember('member'); if(!member) return replyError(i,'تعذر العثور على العضو.');
        if(!canManage(member,i.member)) return replyError(i,'لا يمكن طرد عضو أعلى رتبةً منك أو مالك الخادم.');
        if(!member.kickable) return replyError(i,'رتبة البوت أو صلاحياته لا تسمح بطرد هذا العضو.');
        if(overModerationLimit(i)) return replyError(i,LIMIT_TEXT);
        await member.kick(i.options.getString('reason')||'طلب طرد');
        await i.reply({embeds:[embed(`${AR.ok} تم الطرد`,`تم طرد **${member.user.tag}**.`,0x57F287)]});
        break;
      }
      case 'timeout': {
        if(!i.memberPermissions.has(PermissionFlagsBits.ModerateMembers)) return replyError(i,'ليست لديك صلاحية الإيقاف المؤقت.');
        const member=i.options.getMember('member'); if(!member||!canManage(member,i.member)) return replyError(i,'العضو غير صالح للإيقاف أو رتبتك أقل منه.');
        if(!member.moderatable) return replyError(i,'لا يستطيع البوت إيقاف هذا العضو (رتبة أعلى أو صلاحية مدير).');
        const minutes=i.options.getInteger('minutes'); await member.timeout(minutes*60000,i.options.getString('reason')||'إيقاف مؤقت');
        await i.reply({embeds:[embed(`${AR.ok} تم الإيقاف`,`تم إيقاف **${member.user.tag}** لمدة ${arabicTime(minutes*60000)}.`,0x57F287)]});
        break;
      }
      case 'untimeout': {
        if(!i.memberPermissions.has(PermissionFlagsBits.ModerateMembers)) return replyError(i,'ليست لديك صلاحية إلغاء الإيقاف.');
        const member=i.options.getMember('member'); if(!member) return replyError(i,'تعذر العثور على العضو.');
        if(!canManage(member,i.member)||!member.moderatable) return replyError(i,'لا يمكن تعديل إيقاف هذا العضو.');
        await member.timeout(null); await i.reply({embeds:[embed(`${AR.ok} تم إلغاء الإيقاف`,`تم إلغاء الإيقاف عن **${member.user.tag}**.`,0x57F287)]});
        break;
      }
      case 'warn': {
        if(!i.memberPermissions.has(PermissionFlagsBits.ModerateMembers)) return replyError(i,'ليست لديك صلاحية إعطاء الإنذارات.');
        const member=i.options.getMember('member'); const reason=i.options.getString('reason');
        if(!member||member.id===i.guild.ownerId) return replyError(i,'لا يمكن إنذار المالك.');
        if(!canManage(member,i.member)) return replyError(i,'لا يمكنك إنذار عضو أعلى رتبةً منك أو مالك الخادم.');
        addWarning(i.guildId,member.id,i.user.id,reason); const warnings=getWarnings(i.guildId,member.id);
        const escalation=await escalate(member,warnings.length);
        await i.reply({embeds:[embed(`${AR.warn} تم تسجيل إنذار`,`تم إنذار <@${member.id}>. العدد الحالي: ${warnings.length}\nالسبب: ${reason}${escalation?'\n'+escalation:''}`,0xFEE75C)]});
        break;
      }
      case 'warnings': {
        const member=i.options.getMember('member'); if(!member) return replyError(i,'تعذر العثور على العضو.');
        if(member.id!==i.user.id&&!i.memberPermissions.has(PermissionFlagsBits.ModerateMembers)) return replyError(i,'لا يمكنك عرض إنذارات غيرك.');
        const warnings=getWarnings(i.guildId,member.id); const text=warnings.length?warnings.slice(0,10).map((w,n)=>`${n+1}. ${w.reason.slice(0,300)} — <t:${Math.floor(w.created_at/1000)}:R>`).join('\n'):'لا توجد إنذارات مسجلة.';
        await i.reply({embeds:[embed(`إنذارات ${member.user.username}`,text,0x5865F2)],ephemeral:true});
        break;
      }
      case 'clear': {
        if(!i.memberPermissions.has(PermissionFlagsBits.ManageMessages)) return replyError(i,'ليست لديك صلاحية إدارة الرسائل.');
        if(!i.channel?.isTextBased()) return replyError(i,'هذه القناة ليست نصية.');
        await i.deferReply({ephemeral:true});
        const amount=i.options.getInteger('amount'); const deleted=await i.channel.bulkDelete(amount,true);
        await i.editReply({embeds:[embed(`${AR.ok} تم التنظيف`,`تم حذف ${deleted.size} رسالة (الأقدم من 14 يومًا لا يمكن حذفها دفعة واحدة).`,0x57F287)]});
        break;
      }
      case 'lock': case 'unlock': {
        if(!i.memberPermissions.has(PermissionFlagsBits.ManageChannels)) return replyError(i,'ليست لديك صلاحية إدارة القنوات.');
        const channel=i.options.getChannel('channel')||i.channel; if(!channel.isTextBased()||!channel.permissionOverwrites) return replyError(i,'القناة المحددة ليست نصية.');
        await channel.permissionOverwrites.edit(i.guild.roles.everyone,{SendMessages:i.commandName==='lock'?false:null},{reason:'تنفيذ أمر القفل عبر DARK GUARD'});
        await i.reply({embeds:[embed(`${AR.ok} تم التحديث`,`تم ${i.commandName==='lock'?'قفل':'فتح'} ${channel}.`,0x57F287)]});
        break;
      }
      case 'slowmode': {
        if(!i.memberPermissions.has(PermissionFlagsBits.ManageChannels)) return replyError(i,'ليست لديك صلاحية إدارة القنوات.');
        const channel=i.options.getChannel('channel')||i.channel; await channel.setRateLimitPerUser(i.options.getInteger('seconds'),'تغيير الوضع البطيء عبر DARK GUARD');
        await i.reply({embeds:[embed(`${AR.ok} تم التحديث`,`تم ضبط الوضع البطيء في ${channel} على ${i.options.getInteger('seconds')} ثانية.`,0x57F287)]});
        break;
      }
      case 'member': {
        const member=i.options.getMember('member')||i.member; await i.reply({embeds:[embed(`معلومات العضو`, `الاسم: ${member.user.tag}\nالمعرف: \`${member.id}\`\nانضم: <t:${Math.floor(member.joinedTimestamp/1000)}:R>\nإنشاء الحساب: <t:${Math.floor(member.user.createdTimestamp/1000)}:R>\nالرتب: ${member.roles.cache.filter(r=>r.id!==i.guildId).map(r=>r.toString()).join('، ')||'لا يوجد'}`,0x5865F2)],ephemeral:true});
        break;
      }
      case 'rank': {
        const member=i.options.getMember('member')||i.member;
        const row=db.prepare('SELECT xp,level FROM xp_users WHERE guild_id=? AND user_id=?').get(i.guildId,member.id)||{xp:0,level:0};
        await i.reply({embeds:[embed(`${AR.level} مستوى ${member.user.username}`,`المستوى: **${row.level}**\nالخبرة: **${row.xp}**`,0x5865F2)],ephemeral:true});
        break;
      }
      case 'leaderboard': {
        const rows=db.prepare('SELECT user_id,xp,level FROM xp_users WHERE guild_id=? ORDER BY xp DESC LIMIT 10').all(i.guildId);
        const text=rows.length?rows.map((r,n)=>`${n+1}. <@${r.user_id}> — المستوى ${r.level} — ${r.xp} خبرة`).join('\n'):'لا توجد خبرة مسجلة بعد.';
        await i.reply({embeds:[embed('لوحة المتصدرين',text,0x5865F2)]});
        break;
      }
      case 'giveaway': {
        if(!i.memberPermissions.has(PermissionFlagsBits.ManageGuild)) return replyError(i,'تحتاج إلى صلاحية إدارة الخادم.');
        const channel=i.options.getChannel('channel')||i.channel; if(!channel.isTextBased()) return replyError(i,'القناة المحددة ليست نصية.');
        const duration=i.options.getInteger('duration'), winners=i.options.getInteger('winners'), prize=i.options.getString('prize'), role=i.options.getRole('role');
        await i.deferReply({ephemeral:true});
        const ends=Date.now()+duration*60000; const row=embed('🎉 مسابقة جديدة',`**الجائزة:** ${prize}\n**الفائزون:** ${winners}\n**تنتهي:** <t:${Math.floor(ends/1000)}:R>${role?`\n**الرتبة المطلوبة:** ${role}`:''}`,0x5865F2).setFooter({text:'اضغط المشاركة أدناه'});
        const button=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('dg:join:x').setLabel('مشاركة في المسابقة').setStyle(ButtonStyle.Primary).setEmoji('🎉'));
        const message=await channel.send({embeds:[row],components:[button]}); button.components[0].setCustomId(`dg:giveaway_join:${message.id}`);
        await message.edit({embeds:[row],components:[button]});
        db.prepare('INSERT INTO giveaways (message_id,guild_id,channel_id,host_id,prize,winner_count,required_role_id,ends_at) VALUES (?,?,?,?,?,?,?,?)').run(message.id,i.guildId,channel.id,i.user.id,prize,winners,role?.id||null,ends);
        await i.editReply({embeds:[embed(`${AR.ok} تم إنشاء المسابقة`,`أُنشئت المسابقة في ${channel}.`,0x57F287)]});
        break;
      }
      case 'stats': {
        if(!i.memberPermissions.has(PermissionFlagsBits.ManageGuild)) return replyError(i,'تحتاج إلى صلاحية إدارة الخادم.');
        await i.deferReply({ephemeral:true});
        const channelIds={...getConfig(i.guildId,'stats','channel_ids',{})};
        const values=await countMembers(i.guild);
        let failed=0;
        for(const [key,label] of Object.entries(LABELS)){
          const existing=channelIds[key]&&await i.guild.channels.fetch(channelIds[key]).catch(()=>null);
          if(existing){ await existing.setName(`${label}: ${values[key]}`).catch(()=>{}); continue; }
          const channel=await i.guild.channels.create({name:`${label}: ${values[key]}`,type:ChannelType.GuildVoice,permissionOverwrites:[{id:i.guild.roles.everyone.id,deny:[PermissionFlagsBits.Connect]}]}).catch(()=>null);
          if(channel)channelIds[key]=channel.id; else failed++;
        }
        setConfig(i.guildId,'stats','channel_ids',channelIds);
        await i.editReply({embeds:[embed(failed?`${AR.warn} اكتمل جزئيًا`:`${AR.ok} تم تجهيز الإحصاءات`,failed?`تعذر إنشاء ${failed} قناة. تحقق من صلاحية إدارة القنوات.`:'قنوات العدادات جاهزة وستُحدث دوريًا عند تغير العضوية.',failed?0xFEE75C:0x57F287)]});
        break;
      }
      case 'reroll': {
        if(!i.memberPermissions.has(PermissionFlagsBits.ManageGuild)) return replyError(i,'تحتاج إلى صلاحية إدارة الخادم.');
        const row=db.prepare('SELECT * FROM giveaways WHERE guild_id=? AND message_id=?').get(i.guildId,i.options.getString('message_id')); if(!row) return replyError(i,'لم يتم العثور على المسابقة.');
        if(row.ended!==1) return replyError(i,'لا يمكن إعادة السحب قبل انتهاء المسابقة.');
        await i.deferReply();
        const participants=await eligibleParticipants(i.guild,row); if(!participants.length) return replyError(i,'لا يوجد مشاركون لإعادة السحب.');
        const previous=JSON.parse(row.winners||'[]');
        const winner=selectWinners(participants,1,previous)[0];
        if(!winner) return replyError(i,'لا يوجد مشارك مؤهل جديد لإعادة السحب.');
        db.prepare('UPDATE giveaways SET winners=? WHERE message_id=?').run(JSON.stringify([...previous,winner]),row.message_id);
        await i.editReply({content:`<@${winner}>`,embeds:[embed('🎉 إعادة السحب',`الفائز الجديد: <@${winner}>`,0x5865F2)]});
        break;
      }
      case 'ticket': {
        if(!i.memberPermissions.has(PermissionFlagsBits.ManageGuild)) return replyError(i,'تحتاج إلى صلاحية إدارة الخادم.');
        const categories=ticketCategories(i.guildId);
        const rows=[];
        for(let index=0;index<categories.length;index+=4){
          const row=new ActionRowBuilder();
          for(const category of categories.slice(index,index+4)){
            row.addComponents(new ButtonBuilder().setCustomId(`dg:ticket_open:${category}`).setLabel(category).setEmoji('🎫').setStyle(ButtonStyle.Primary));
          }
          rows.push(row);
        }
        const panelChannelId=getConfig(i.guildId,'tickets','panel_channel_id');
        const panelChannel=panelChannelId?await i.guild.channels.fetch(panelChannelId).catch(()=>i.channel):i.channel;
        if(!panelChannel?.isTextBased()) return replyError(i,'قناة لوحة التذاكر غير نصية أو غير متاحة.');
        await panelChannel.send({embeds:[embed('الدعم الفني', 'اختر فئة لفتح تذكرة خاصة مع فريق الدعم.',0x5865F2)],components:rows});
        await i.reply({embeds:[embed(`${AR.ok} تم الإرسال`,'تم نشر لوحة التذاكر.',0x57F287)],ephemeral:true});
        break;
      }
      case 'verify': {
        if(!i.memberPermissions.has(PermissionFlagsBits.ManageGuild)) return replyError(i,'تحتاج إلى صلاحية إدارة الخادم.');
        if(!getSystemSetting(i.guildId,'members','verification_role_id')) return replyError(i,'حدد رتبة التحقق أولًا من /config ثم قسم العضوية.');
        const channelId=getConfig(i.guildId,'members','verification_channel_id');
        const channel=channelId?await i.guild.channels.fetch(channelId).catch(()=>i.channel):i.channel;
        if(!channel?.isTextBased()) return replyError(i,'قناة التحقق المحددة غير نصية أو غير متاحة.');
        const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('dg:verify').setLabel('تأكيد وأنا لست روبوتًا').setEmoji('✅').setStyle(ButtonStyle.Success));
        await channel.send({embeds:[embed('التحقق من العضوية','اضغط الزر أدناه لإكمال التحقق والحصول على الرتب المخصصة.',0x57F287)],components:[row]}); await i.reply({embeds:[embed(`${AR.ok} تم الإرسال`,'تم نشر لوحة التحقق.',0x57F287)],ephemeral:true});
        break;
      }
      case 'custom': {
        if(!i.memberPermissions.has(PermissionFlagsBits.ManageGuild)) return replyError(i,'تحتاج إلى صلاحية إدارة الخادم.');
        const action=i.options.getString('action'), name=i.options.getString('name')?.trim().toLowerCase(), response=i.options.getString('response'), permission=i.options.getString('permission')||'manage_guild';
        if(action==='list') { const rows=db.prepare('SELECT name,response FROM custom_commands WHERE guild_id=?').all(i.guildId); return i.reply({embeds:[embed('الأوامر المخصصة',rows.length?rows.map(r=>`• **${r.name}** — ${r.response.slice(0,80)}`).join('\n').slice(0,4000):'لا توجد أوامر مخصصة.',0x5865F2)],ephemeral:true}); }
        if(!name) return replyError(i,'يجب تحديد اسم الأمر.');
        if(action==='delete') { const result=db.prepare('DELETE FROM custom_commands WHERE guild_id=? AND name=?').run(i.guildId,name); return i.reply({embeds:[embed(result.changes?`${AR.ok} تم الحذف`:`${AR.error} غير موجود`,result.changes?'تم حذف الأمر المخصص.':'لا يوجد أمر بهذا الاسم.',result.changes?0x57F287:0xE74C3C)],ephemeral:true}); }
        if(!response) return replyError(i,'يجب تحديد الرد العربي.');
        if(!/^[^\s\/!]{1,32}$/.test(name)) return replyError(i,'اسم الأمر كلمة واحدة حتى 32 حرفًا دون / أو !.');
        if(response.length>2000) return replyError(i,'الرد أطول من 2000 حرف.');
        db.prepare(`INSERT INTO custom_commands (guild_id,name,response,permission,created_by,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(guild_id,name) DO UPDATE SET response=excluded.response,permission=excluded.permission,updated_at=excluded.updated_at`).run(i.guildId,name,response,permission,i.user.id,Date.now());
        await i.reply({embeds:[embed(`${AR.ok} تم الحفظ`,`تم ${action==='edit'?'تعديل':'إنشاء'} الأمر **${name}**.`,0x57F287)],ephemeral:true});
        break;
      }
      case 'restorelockdown': {
        if(!canManageProtection(i)) return replyError(i,'استعادة القفل متاحة لمالك الخادم والموثوقين فقط.');
        await i.deferReply({ephemeral:true});
        const {restored,failed}=await restoreLockdown(i.guild);
        await i.editReply({embeds:[embed(failed?`${AR.warn} استعادة جزئية`:`${AR.ok} تمت الاستعادة`,`تمت استعادة ${restored} قناة.${failed?` تعذرت ${failed} قناة وبقيت لقطتها محفوظة لإعادة المحاولة.`:''}`,failed?0xFEE75C:0x57F287)]});
        break;
      }
      case 'trust': {
        if(i.user.id!==i.guild.ownerId) return replyError(i,'قائمة الثقة يديرها مالك الخادم فقط.');
        const action=i.options.getString('action'); let type,id;
        if(action.startsWith('user')) { type='user'; id=i.options.getUser('target')?.id; } else { type='role'; id=i.options.getRole('role')?.id; }
        if(!id) return replyError(i,'حدد المستخدم أو الرتبة المستهدفة.');
        if(action.endsWith('add')) db.prepare('INSERT OR IGNORE INTO trusted_entities (guild_id,entity_type,entity_id,added_by,created_at) VALUES (?,?,?,?,?)').run(i.guildId,type,id,i.user.id,Date.now());
        else db.prepare('DELETE FROM trusted_entities WHERE guild_id=? AND entity_type=? AND entity_id=?').run(i.guildId,type,id);
        await i.reply({embeds:[embed(`${AR.ok} تم التحديث`,action.endsWith('add')?'تمت الإضافة إلى قائمة الثقة.':'تمت الإزالة من قائمة الثقة.',0x57F287)],ephemeral:true});
        break;
      }
      default:
        await i.reply({content:'تعذر العثور على تنفيذ هذا الأمر.',ephemeral:true});
    }
  } catch (error) {
    console.error('خطأ أمر:',error); await replyError(i,'حدثت مشكلة غير متوقعة. تأكد من صلاحيات البوت والموارد المحددة.');
  }
}

async function handleButton(i) {
  try {
    const [,action,...parts]=i.customId.split(':');
    if(action==='giveaway_join') { const messageId=parts[0]; const row=db.prepare('SELECT * FROM giveaways WHERE message_id=?').get(messageId); if(!getSystemSetting(i.guildId,'giveaways','enabled',true)) return i.reply({content:'نظام المسابقات معطّل حاليًا.',ephemeral:true}); if(!row||row.ended) return i.reply({content:'انتهت هذه المسابقة.',ephemeral:true}); if(row.required_role_id&&!i.member.roles.cache.has(row.required_role_id)) return i.reply({content:'لا تمتلك الرتبة المطلوبة للمشاركة.',ephemeral:true}); if(row.ends_at<=Date.now()) return i.reply({content:'انتهت مدة هذه المسابقة.',ephemeral:true}); let participants=JSON.parse(row.participants||'[]'); if(!participants.includes(i.user.id)){ participants.push(i.user.id); db.prepare('UPDATE giveaways SET participants=? WHERE message_id=?').run(JSON.stringify(participants),messageId); } await i.reply({content:`تم تسجيل مشاركتك في المسابقة (المشاركون: ${participants.length}).`,ephemeral:true}); }
    if(action==='verify') {
      if(!getSystemSetting(i.guildId,'members','enabled',true)) return replyError(i,'نظام العضوية معطّل حاليًا.');
      const roleId=getSystemSetting(i.guildId,'members','verification_role_id');
      if(!roleId) return replyError(i,'لم تُضبط رتبة التحقق بعد. أبلغ الإدارة.');
      if(!await addSafeRole(i.member,roleId,'التحقق التفاعلي')) return replyError(i,'تعذر منح رتبة التحقق. أبلغ الإدارة.');
      await i.reply({content:'تم التحقق بنجاح.',ephemeral:true});
    }
    if(action==='ticket_open') await openTicket(i);
    if(action==='ticket_close') await closeTicket(i);
    if(action==='ticket_reopen') await reopenTicket(i);
    if(action==='ticket_claim') await claimTicket(i);
    if(['config_modal','voice_limit','voice_timeout','page','home'].includes(action)) await dashboard.handleDashboardButton(i,action,parts);
  } catch(error){ console.error(error); await replyError(i,'تعذر تنفيذ الإجراء.'); }
}

function ticketCategories(guildId) {
  const stored=getSystemSetting(guildId,'tickets','categories',['عام','دعم فني','تقارير']);
  const list=(Array.isArray(stored)?stored:[])
    .filter((category,index,array)=>typeof category==='string'&&category.trim()&&!category.includes(':')&&array.indexOf(category)===index)
    .map(category=>category.slice(0,40)).slice(0,5);
  return list.length?list:['عام'];
}

async function openTicket(i) {
  if(!getSystemSetting(i.guildId,'tickets','enabled',true)) return replyError(i,'نظام التذاكر معطّل حاليًا.');
  const lock=`${i.guildId}:${i.user.id}`;
  if(openingTickets.has(lock)) return replyError(i,'تذكرتك قيد الإنشاء.');
  openingTickets.add(lock);
  try {
    await i.deferReply({ephemeral:true});
    const existing=db.prepare("SELECT channel_id FROM tickets WHERE guild_id=? AND owner_id=? AND status='open'").all(i.guildId,i.user.id);
    for(const item of existing){
      const found=await i.guild.channels.fetch(item.channel_id).catch(()=>null);
      if(found) return await i.editReply({content:`لديك تذكرة مفتوحة بالفعل: ${found}`});
    }
    const categoryId=getConfig(i.guildId,'tickets','category_id');
    const staffRoleId=getConfig(i.guildId,'tickets','staff_role_id');
    const requested=i.customId.split(':')[2];
    const category=ticketCategories(i.guildId).includes(requested)?requested:'عام';
    const access=[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.ReadMessageHistory];
    const channel=await i.guild.channels.create({
      name:`تذكرة-${i.user.username}`.slice(0,100),
      type:ChannelType.GuildText,
      parent:categoryId||undefined,
      permissionOverwrites:[
        {id:i.guildId,deny:[PermissionFlagsBits.ViewChannel]},
        {id:i.user.id,allow:access},
        {id:i.client.user.id,allow:[...access,PermissionFlagsBits.ManageChannels,PermissionFlagsBits.AttachFiles,PermissionFlagsBits.EmbedLinks]},
        ...(staffRoleId?[{id:staffRoleId,allow:access}]:[])
      ]
    });
    const result=db.prepare('INSERT INTO tickets (guild_id,channel_id,owner_id,category,status,created_at) VALUES (?,?,?,?,?,?)').run(i.guildId,channel.id,i.user.id,category,'open',Date.now());
    const controls=new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('dg:ticket_claim').setLabel('استلام التذكرة').setStyle(ButtonStyle.Secondary).setEmoji('🙋'),
      new ButtonBuilder().setCustomId('dg:ticket_close').setLabel('إغلاق التذكرة').setStyle(ButtonStyle.Danger).setEmoji('🔒')
    );
    await channel.send({embeds:[embed('تذكرة دعم',`مرحبًا <@${i.user.id}>. سيراجع فريق الدعم تذكرتك.\nالفئة: **${category}**\nرقم التذكرة: \`${result.lastInsertRowid}\``,0x5865F2)],components:[controls]});
    await i.editReply({content:`تم إنشاء تذكرتك: ${channel}`});
  } finally { openingTickets.delete(lock); }
}

const findTicket=i=>db.prepare('SELECT * FROM tickets WHERE guild_id=? AND channel_id=?').get(i.guildId,i.channelId);

function ticketStaffAllowed(i) {
  return canUseTicketStaff(i.member,i.guild,getConfig(i.guildId,'tickets','staff_role_id'));
}

async function claimTicket(i) {
  const row=findTicket(i);
  if(!row||row.status==='closed') return replyError(i,'هذه ليست تذكرة مفتوحة مسجلة.');
  if(!ticketStaffAllowed(i)) return replyError(i,'لا تملك صلاحية استلام التذاكر.');
  if(row.claimer_id) return replyError(i,`التذكرة مستلمة بالفعل بواسطة <@${row.claimer_id}>.`);
  db.prepare('UPDATE tickets SET claimer_id=? WHERE id=?').run(i.user.id,row.id);
  await i.reply({content:`تم استلام التذكرة بواسطة <@${i.user.id}>.`});
}

async function closeTicket(i) {
  const row=findTicket(i);
  if(!row) return replyError(i,'هذه ليست تذكرة مسجلة.');
  if(!ticketStaffAllowed(i)) return replyError(i,'لا تملك صلاحية إغلاق التذاكر.');
  if(row.status==='closed') return replyError(i,'التذكرة مغلقة بالفعل.');
  await i.deferReply();

  let messages;
  try { messages=await fetchAllMessages(i.channel); }
  catch(error){ console.error('تعذر جلب رسائل التذكرة:',error.message); return replyError(i,'تعذر حفظ نسخة المحادثة، لذلك لم تُغلق التذكرة. تحقق من صلاحية قراءة السجل.'); }
  const transcriptText=`${renderTranscript(messages,row)}أُغلقت: ${new Date().toISOString()}\n`;
  const transcriptDir=path.join(process.cwd(),'data','transcripts');
  fs.mkdirSync(transcriptDir,{recursive:true});
  const transcriptPath=path.join(transcriptDir,`ticket-${row.id}-${Date.now()}.txt`);
  fs.writeFileSync(transcriptPath,transcriptText,'utf8');

  await i.channel.permissionOverwrites.edit(row.owner_id,{ViewChannel:false,SendMessages:false},{type:OverwriteType.Member});
  db.prepare("UPDATE tickets SET status='closed',closed_at=? WHERE id=?").run(Date.now(),row.id);
  const reopen=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('dg:ticket_reopen').setLabel('إعادة فتح التذكرة').setStyle(ButtonStyle.Success).setEmoji('🔓'));
  await i.editReply({embeds:[embed('تم إغلاق التذكرة','أغلقت التذكرة وحُفظت نسخة من المحادثة المتاحة.',0xE74C3C)],components:[reopen],files:[new AttachmentBuilder(transcriptPath,{name:`ticket-${row.id}.txt`})]});
}

async function reopenTicket(i) {
  const row=findTicket(i);
  if(!row) return replyError(i,'هذه ليست تذكرة مسجلة.');
  if(!ticketStaffAllowed(i)) return replyError(i,'لا تملك صلاحية إعادة فتح التذاكر.');
  if(row.status!=='closed') return replyError(i,'التذكرة مفتوحة بالفعل.');
  await i.channel.permissionOverwrites.edit(row.owner_id,{ViewChannel:true,SendMessages:true,ReadMessageHistory:true},{type:OverwriteType.Member});
  db.prepare("UPDATE tickets SET status='open',closed_at=NULL WHERE id=?").run(row.id);
  await i.reply({embeds:[embed(`${AR.ok} تم إعادة فتح التذكرة`,'عادت التذكرة إلى الحالة المفتوحة.',0x57F287)]});
}

// يمرر المحمّل العميل أولًا ثم التفاعل.
module.exports = { name:'interactionCreate', once:false, execute:(client, interaction) => execute(interaction) };