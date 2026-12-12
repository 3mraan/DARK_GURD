'use strict';
const { getConfig, db, isTrusted } = require('../database');
const { canExecuteCustomCommand, getMessageProcessingPlan } = require('../message-utils');
const { getSystemSetting, toNumber } = require('../config-utils');
const { calculateLevel } = require('../security-utils');
const { addSafeRole } = require('../permissions');
const protection = require('../message-protection');

module.exports = {
  name:'messageCreate', once:false,
  async execute(client,message) {
    if(!message.guild||message.author.bot||message.webhookId||!message.member) return;
    const securityExempt=protection.isSecurityExempt(message);
    const securityEnabled=protection.securityEnabled(message.guild.id);
    let hasViolation=false;
    if(securityEnabled&&!securityExempt) {
      const settings=protection.securitySettings(message.guild.id);
      const violation=protection.findViolation(message,settings);
      if(violation) {
        hasViolation=true;
        await protection.punishMessageViolation(message,violation,settings);
      }
    }

    const plan=getMessageProcessingPlan(securityEnabled,securityExempt,hasViolation);
    if(plan.runCustomCommand) await handleCustom(client,message);
    if(plan.runXp) await handleXp(message);
  }
};

async function handleXp(message) {
  const settings=getConfig(message.guild.id,'levels','settings',{});
  if(!getSystemSetting(message.guild.id,'levels','enabled',true))return;
  const now=Date.now();
  const cooldown=toNumber(getSystemSetting(message.guild.id,'levels','cooldown_ms',settings.cooldown_ms),60000,0);
  const reward=toNumber(getSystemSetting(message.guild.id,'levels','xp_reward',settings.xp_reward),15,0,10000);
  const row=db.prepare('SELECT xp,level,last_xp_at FROM xp_users WHERE guild_id=? AND user_id=?').get(message.guild.id,message.author.id)||{xp:0,level:0,last_xp_at:0};
  if(now-row.last_xp_at<cooldown)return;
  const xp=row.xp+reward; const level=calculateLevel(xp);
  db.prepare(`INSERT INTO xp_users (guild_id,user_id,xp,level,last_xp_at) VALUES (?,?,?,?,?)
    ON CONFLICT(guild_id,user_id) DO UPDATE SET xp=excluded.xp,level=excluded.level,last_xp_at=excluded.last_xp_at`).run(message.guild.id,message.author.id,xp,level,now);
  if(level>row.level){
    const rewards=db.prepare('SELECT role_id FROM xp_rewards WHERE guild_id=? AND level>? AND level<=?').all(message.guild.id,row.level,level);
    for(const item of rewards) await addSafeRole(message.member,item.role_id,'مكافأة مستوى');
    await message.channel.send(`✨ تهانينا <@${message.author.id}>! وصل إلى المستوى **${level}**.`).catch(()=>{});
  }
}

async function handleCustom(client,message) {
  if(!getSystemSetting(message.guild.id,'custom','enabled',true))return;
  if(!message.content.startsWith('!')&&!message.content.match(/^\/[^\s]/)) return;
  const name=message.content.slice(1).trim().split(/\s+/)[0].toLowerCase();
  if(!name) return;
  const command=db.prepare('SELECT response,permission FROM custom_commands WHERE guild_id=? AND name=?').get(message.guild.id,name);
  if(!command) return;
  const allowed=canExecuteCustomCommand(message.member,isTrusted(message.guild,message.author.id),command.permission);
  if(allowed) await message.reply(command.response).catch(()=>{});
}