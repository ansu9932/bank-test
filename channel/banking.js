'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { answer, instructions, emailPrompt, unmatched, choice } = require('./bankingMenu');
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
  let generation = 0;
  function stop(sender) {
    const chat = chats.get(sender);
    if (chat) {
      chats.delete(sender);
      return bank({ op: 'stop', handle: chat.handle }).catch(() => {});
    }
  }
  function clear() { generation++; for (const sender of chats.keys()) stop(sender); }
  function prune() { for (const [sender, chat] of chats) if (chat.until <= clock()) stop(sender); }
  const valid = chat => chats.get(chat.sender) === chat && chat.until > clock();
  async function admitted(from, number) {
    const phone = await resolveSender(from, call);
    if (!phone || phone === number) return false;
    return (await bank({ op: 'admit', phone, number, published: false })).allowed === true;
  }
  async function respond(context) {
    const { from, sender, word, text, language, number, published } = context;
    const current = generation;
    const hi = language === 'hi';
    const t = (en, hindi) => hi ? hindi : en;
    const option = choice(word);
    const retry = t('Your session has ended. Send HI to verify your registered email again. Send 9 for help.',
      'आपका सत्र समाप्त हो गया है। पंजीकृत ईमेल की फिर से पुष्टि के लिए HI भेजें। सहायता के लिए 9 भेजें।');
    const locked = t('Too many attempts. Wait 15 minutes and send HI again.',
      'बहुत बार कोशिश की गई है। 15 मिनट बाद फिर से HI भेजें।');
    let chat = chats.get(sender);
    if (chat && !valid(chat)) { stop(sender); chat = null; }
    const code = /^chat-[a-f0-9]{8}$/.test(word) ? word.toUpperCase() : null;
    if (chat?.phase !== 'active' && option === 9) return reply('9', language);
    if (!chat && !startWords.includes(word) && word !== '0') return retry;
    if (chat?.phase === 'active' && code) return t('Already verified. Send MENU or STOP.', 'पुष्टि हो चुकी है। MENU या STOP भेजें।');
    if (chat?.phase === 'active' && option < 0) return answer(-1, {}, hi);
    // Normalize commands separately. Never apply compatibility folding or
    // whitespace removal to an address supplied for account matching.
    const email = text.trim();
    if (chat?.phase === 'email' && (email.length > 200 || !/^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(email))) return emailPrompt(hi);
    if (chat?.phase === 'pending' && !code && (word !== 'resend' || clock() < chat.started + 60000)) return instructions(hi);
    const phone = await resolveSender(from, call);
    if (generation !== current) return;
    if (!phone || phone === number) {
      stop(sender);
      return t('Unable to confirm the sender. Send HI to retry or 9 for help.', 'नंबर की पुष्टि नहीं हुई। HI या सहायता के लिए 9 भेजें।');
    }
    if (!chat) {
      const handle = crypto.randomBytes(32).toString('hex');
      const result = await bank({ op: 'begin', handle, phone, number, published });
      if (generation !== current) { await bank({ op: 'stop', handle }); return; }
      if (result.state === 'unmatched') { context.unmatched = true; return unmatched(hi); }
      if (result.state === 'locked') return locked;
      if (result.state !== 'email' || result.expires <= clock()) return retry;
      chats.set(sender, { sender, handle, phase: 'email', until: result.expires });
      return emailPrompt(hi);
    }
    const session = { handle: chat.handle, phone, number, published };
    if (chat.phase !== 'active' && !code) {
      const request = chat.phase === 'email' ? { op: 'email', email } : { op: 'resend' };
      const result = await bank({ ...session, ...request });
      if (generation !== current) return;
      if (!valid(chat)) return retry;
      if (result.state === 'locked') { stop(sender); return locked; }
      if (result.state === 'mismatch') return t('That email doesn’t match this number. Check the address and try again, or send 9 for help.',
        'ईमेल इस नंबर से मेल नहीं खाता। पता जाँचकर फिर भेजें या सहायता के लिए 9 भेजें।');
      if (result.state === 'wait') return t('Code limit reached. Please wait before trying again, or send 9 for help.',
        'कोड की सीमा पूरी हुई। कुछ देर बाद फिर कोशिश करें या सहायता के लिए 9 भेजें।');
      if (result.state !== 'pending') { stop(sender); return retry; }
      Object.assign(chat, { phase: 'pending', started: clock(), until: result.expires });
      return instructions(hi);
    }
    if (code) {
      const result = await bank({ ...session, op: 'verify', code });
      if (generation !== current) return;
      if (result.state === 'invalid') return t('That chat code did not match. Check the latest email or send RESEND.',
        'चैट कोड सही नहीं है। नया ईमेल देखें या RESEND भेजें।');
      if (result.state !== 'active' || !valid(chat)) { stop(sender); return retry; }
      Object.assign(chat, { phase: 'active', until: result.expires });
      return t('Email verified.\n', 'ईमेल की पुष्टि हो गई है।\n') + answer(0, result.data, hi);
    }
    const result = await bank({ ...session, op: 'read', option });
    if (generation !== current) return;
    if (result.state !== 'active' || !valid(chat)) { stop(sender); return retry; }
    chat.until = result.expires;
    return answer(option, result.data, hi, word);
  }

  const active = sender => chats.get(sender)?.phase === 'active' && valid(chats.get(sender));
  return { respond, stop, prune, clear, admitted, active };
}
module.exports = { bankClient, privateChats, resolveSender };
