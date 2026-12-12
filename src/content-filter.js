'use strict';

const INVITE_PATTERN = /(discord\.gg\/|discord(?:app)?\.com\/invite\/)/i;

function extractHosts(content) {
  return [...String(content).matchAll(/https?:\/\/[^\s<>]+/gi)].map(match => {
    try { return new URL(match[0]).hostname.replace(/^www\./, '').toLowerCase(); } catch { return match[0].toLowerCase(); }
  });
}

function getContentViolation(content, settings = {}) {
  if (settings.anti_invite !== false && INVITE_PATTERN.test(content)) return 'نشر دعوة دسكورد';
  if (settings.anti_link !== false) {
    const allowed = (Array.isArray(settings.allowed_domains) ? settings.allowed_domains : [])
      .map(domain => String(domain).replace(/^www\./, '').toLowerCase());
    if (extractHosts(content).some(host => !allowed.some(domain => host === domain || host.endsWith(`.${domain}`)))) {
      return 'نشر رابط غير مسموح';
    }
  }
  return null;
}

module.exports = { extractHosts, getContentViolation };
