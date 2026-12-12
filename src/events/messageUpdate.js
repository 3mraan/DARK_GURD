'use strict';
const protection = require('../message-protection');
const { getContentViolation } = require('../content-filter');

// يمنع تجاوز فلتر الروابط والدعوات بتعديل الرسالة. لا يسجل أي تعديلات.
module.exports = {
  name: 'messageUpdate', once: false,
  async execute(client, oldMessage, newMessage) {
    const message = newMessage.partial ? await newMessage.fetch().catch(() => null) : newMessage;
    if (!message?.guild || !message.author || message.author.bot || message.webhookId || !message.member) return;
    if (!oldMessage.partial && oldMessage.content === message.content) return;
    if (!protection.securityEnabled(message.guild.id) || protection.isSecurityExempt(message)) return;
    const settings = protection.securitySettings(message.guild.id);
    const reason = getContentViolation(message.content, settings);
    if (reason) await protection.punishMessageViolation(message, reason, settings);
  }
};
