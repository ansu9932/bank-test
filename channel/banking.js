'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { answer, instructions, choice } = require('./bankingMenu');
const { reply, startWords } = require('./menu');

function bankClient(socketPath = '/run/banking/bank.sock') {
  return payload => new Promise((resolve, reject) => {
    const req = http.request({ socketPath, path: '/', method: 'POST', agent: false,
      signal: AbortSignal.timeout(5000), headers: { 'Content-Type': 'application/json' },
    }, async res => {
      try {
        if (res.statusCode !== 200) throw Error('Bank unavailable');
        let data = '';
        for await (const part of res) {
          data += part;
          if (data.length > 4096) throw Error('Invalid response');
        }
        resolve(JSON.parse(data));
      } catch (err) { res.destroy(); reject(err); }
    });
    req.on('error', reject);
    req.end(JSON.stringify(payload));
  });
}

async function resolveSender(from, call) {
  if (/^\d{6,22}@lid$/.test(from)) {
    const record = await call('/default/lids/' + encodeURIComponent(from));
    if (record?.lid !== from || typeof record.pn !== 'string') return null;
    from = record.pn;
  }
  return /^([1-9]\d{6,14})@c\.us$/.exec(from)?.[1] || null;
}

function privateChats({ bank, call, clock }) {
  // Keep only opaque sender and session keys in memory. No message text, email,
  // raw phone numbers or chat codes go to SQLite.
  const chats = new Map();
  function stop(sender) {
    const chat = chats.get(sender);
    if (chat) {
      chats.delete(sender);
      return bank({ op: 'stop', handle: chat.handle }).catch(() => {});
    }
  }
  function clear() { for (const sender of chats.keys()) stop(sender); }
  function prune() { for (const [sender, chat] of chats) if (chat.until <= clock()) stop(sender); }
  const valid = chat => chats.get(chat.sender) === chat && chat.until > clock();
  async function admitted(from, number) {
    const phone = await resolveSender(from, call);
    if (!phone || phone === number) return false;
    return (await bank({ op: 'admit', phone, number })).allowed === true;
  }
  async function respond({ from, sender, word, language, number }) {
    const hi = language === 'hi';
    const t = (en, hindi) => hi ? hindi : en;
    const option = choice(word);
    const retry = t('Your session has ended. Send HI for a new CHAT- code at your registered email. Send 9 for help.',
      'आपका सत्र समाप्त हो गया है। पंजीकृत ईमेल पर नया CHAT- कोड पाने के लिए HI भेजें। सहायता के लिए 9 भेजें।');
    let chat = chats.get(sender);
    if (chat && !valid(chat)) { stop(sender); chat = null; }
    const code = /^chat-[a-f0-9]{8}$/.test(word) ? word.toUpperCase() : null;
    if (code && (!chat || chat.active)) return chat?.active ? t('Already verified. Send MENU or STOP.', 'पुष्टि हो चुकी है। MENU या STOP भेजें।') : retry;
    if (option === -1 && word !== 'resend' && !code && (!chat || chat.active)) return answer(-1, {}, hi);
    if (!chat?.active && option === 9) return reply('9', language);
    if (!chat && word !== 'resend' && !startWords.includes(word) && word !== '0') return retry;
    if (chat && !chat.active && !code && (word !== 'resend' || clock() < chat.started + 60000)) return instructions(hi);
    const phone = await resolveSender(from, call);
    if (!phone || phone === number) {
      stop(sender);
      return t('Unable to confirm the sender. Send HI to retry or 9 for help.', 'नंबर की पुष्टि नहीं हुई। HI या सहायता के लिए 9 भेजें।');
    }
    if (code) {
      const result = await bank({ op: 'verify', handle: chat.handle, phone, number, code });
      if (result.state === 'invalid') return t('That chat code did not match. Check the latest email or send RESEND.',
        'चैट कोड सही नहीं है। नया ईमेल देखें या RESEND भेजें।');
      if (result.state !== 'active' || !valid(chat)) { stop(sender); return retry; }
      chat.active = true;
      chat.until = result.expires;
      return answer(0, result.data, hi);
    }
    if (!chat?.active) {
      if (chat) stop(sender);
      const handle = crypto.randomBytes(32).toString('hex');
      const started = clock();
      const result = await bank({ op: 'begin', handle, phone, number });
      if (result.state === 'wait') return t('Code limit reached. Try HI again later, or send 9 for help.',
        'कोड की सीमा पूरी हुई। कुछ देर बाद HI या सहायता के लिए 9 भेजें।');
      if (result.state !== 'pending') return retry;
      chats.set(sender, { sender, handle, started, until: result.expires });
      return instructions(hi);
    }
    if (option < 0) return answer(-1, {}, hi);
    const result = await bank({ op: 'read', handle: chat.handle, phone, number, option });
    if (result.state !== 'active' || !valid(chat)) { stop(sender); return retry; }
    chat.until = result.expires;
    return answer(option, result.data, hi, word);
  }
  const active = sender => chats.get(sender)?.active === true && valid(chats.get(sender));
  return { respond, stop, prune, clear, admitted, active };
}
module.exports = { bankClient, privateChats, resolveSender };
