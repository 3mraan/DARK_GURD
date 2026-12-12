'use strict';

async function fetchAllMessages(channel, pageSize = 100) {
  const messages = [];
  let before;
  while (true) {
    const page = await channel.messages.fetch({ limit: pageSize, ...(before ? { before } : {}) });
    if (!page.size) break;
    messages.push(...page.values());
    const oldest = page.last();
    if (!oldest || page.size < pageSize) break;
    before = oldest.id;
  }
  return messages.reverse();
}

function renderTranscript(messages, ticket) {
  let transcript = `DARK GUARD - تذكرة رقم ${ticket.id}\nصاحب التذكرة: ${ticket.owner_id}\nالفئة: ${ticket.category}\n\n`;
  for (const message of messages) {
    transcript += `[${message.createdAt.toISOString()}] ${message.author?.tag || message.author?.id}: ${message.content || '(مرفق أو محتوى مدمج)'}\n`;
    if (message.attachments?.size) {
      for (const attachment of message.attachments.values()) transcript += `مرفق: ${attachment.url}\n`;
    }
  }
  return transcript;
}

module.exports = { fetchAllMessages, renderTranscript };
