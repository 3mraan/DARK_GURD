'use strict';
const { PermissionFlagsBits } = require('discord.js');

function canExecuteCustomCommand(member, trusted, permission) {
  if (trusted || member.permissions.has(PermissionFlagsBits.Administrator) || member.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  return permission === 'everyone';
}

function getMessageProcessingPlan(securityEnabled, securityExempt, hasViolation = false) {
  const runSecurity = Boolean(securityEnabled && !securityExempt);
  return {
    runSecurity,
    runCustomCommand: !hasViolation,
    runXp: !hasViolation
  };
}

module.exports = { canExecuteCustomCommand, getMessageProcessingPlan };
