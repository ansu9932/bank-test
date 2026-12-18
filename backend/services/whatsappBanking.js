'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const accounts = require('./whatsappAccounts');
const { pairing } = require('./whatsappPilot');
const { sendWhatsAppCode } = require('./emailService');
const { COOLDOWN_MS, HOURLY_MAX, DAILY_MAX } = require('../utils/otpGuard');

const codeLifetime = 5 * 60_000;
const idleTimeout = 20 * 60_000;
const key = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const ended = { state: 'ended' };

// Sessions are confined to one API process and invalidated by a restart.
// These challenges confer no NetBanking, password reset or transfer access.
function createBanking({ clock = Date.now, lookup = accounts.lookup, details = accounts.details,
  mail = sendWhatsAppCode } = {}) {
  const secret = crypto.randomBytes(32);
  const digest = (...values) => crypto.createHmac('sha256', secret).update(JSON.stringify(values)).digest('hex');
  const subject = ({ user, account }) => digest('account', user.id, user.email, user.phone, account.id);
  const sessions = new Map(), sent = new Map(), mistakes = new Map();
  const close = handle => sessions.delete(handle);
  const valid = (handle, entry) => sessions.get(handle) === entry && entry.expires > clock();
  function prune() {
    const now = clock();
    for (const [handle, entry] of sessions) if (entry.expires <= now) close(handle);
    for (const [id, entry] of mistakes) if (entry.expires <= now) mistakes.delete(id);
    for (const [id, { times }] of sent) {
      while (times.length && times[0] <= now - 86400000) times.shift();
      if (!times.length) sent.delete(id);
    }
  }

  async function begin(handle, phone, sender, testNumber) {
    prune();
    if (sessions.has(handle) || sessions.size >= 500 || mistakes.size >= 4000) return ended;
    const customer = await lookup(phone, clock(), testNumber);
    if (!customer) return { state: 'unmatched' };
    if (sessions.has(handle) || sessions.size >= 500) return ended;
    const binding = subject(customer);
    if (mistakes.get(binding)?.count >= 5) return { state: 'locked' };
    // A greeting never sends email. Remember only an opaque binding until the
    // sender supplies the registered address for this specific account.
    for (const [old, session] of sessions) if (session.sender === sender) close(old);
    const entry = { sender, binding, phase: 'email', expires: clock() + codeLifetime };
    sessions.set(handle, entry);
    return { state: 'email', expires: entry.expires };
  }

  function issue(handle, entry, customer, phone, email) {
    const now = clock();
    const address = customer.user.email.trim().toLowerCase();
    if (entry.phase === 'email') {
      const prior = mistakes.get(entry.binding);
      const failures = prior?.expires > now ? prior : { count: 0, expires: now + 15 * 60_000 };
      if (failures.count >= 5) { close(handle); return { state: 'locked' }; }
      if (typeof email !== 'string' || email.length > 200 || email.trim().toLowerCase() !== address) {
        failures.count++;
        mistakes.set(entry.binding, failures);
        if (failures.count < 5) return { state: 'mismatch' };
        close(handle);
        return { state: 'locked' };
      }
      mistakes.delete(entry.binding);
    }
    // Limit mail by recipient, including across a switch between linked phones.
    const recipient = digest('mail', address);
    const { times = [], consumed = false } = sent.get(recipient) || {};
    if ((!consumed && times.at(-1) > now - COOLDOWN_MS) || times.filter(t => t > now - 3600000).length >= HOURLY_MAX ||
        times.length >= DAILY_MAX || sent.size >= 4000) return { state: 'wait' };
    times.push(now);
    const code = 'CHAT-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    const hash = digest('email-code', handle, code);
    sent.set(recipient, { times, consumed: false, latest: hash });
    Object.assign(entry, { phase: 'pending', code: hash, recipient, attempts: 0, expires: now + codeLifetime });
    // Never use the supplied chat text as a delivery destination. A delayed SMTP
    // failure for a superseded code must not invalidate a more recent challenge.
    const failed = () => { if (entry.code === hash) entry.code = null; };
    Promise.resolve().then(() => mail(customer.user.email, code, phone.slice(-4))).then(result => {
      if (!result?.success) failed();
    }).catch(failed);
    return { state: 'pending', expires: entry.expires };
  }

  async function command({ op, handle, phone, option, number, code, email, published }) {
    if (op === 'stop' && key(handle)) { close(handle); return ended; }
    if (typeof phone !== 'string' || !/^[1-9]\d{6,14}$/.test(phone) || typeof number !== 'string' ||
        !/^[1-9]\d{6,14}$/.test(number) || phone === number) return ended;
    if (op === 'admit') return { allowed: published === false && !!pairing(phone, number, clock()) };
    if (!key(handle) || typeof published !== 'boolean') return ended;
    const sender = digest('phone', phone, number, published);
    const testNumber = published ? null : number;
    if (op === 'begin') return begin(handle, phone, sender, testNumber);
    const entry = sessions.get(handle);
    if (!entry || entry.sender !== sender) return ended;
    if (!valid(handle, entry)) { close(handle); return ended; }
    const greeting = op === 'verify';
    const challenge = op === 'email' || op === 'resend';
    let redeemed;
    if (challenge) {
      if (entry.phase !== (op === 'email' ? 'email' : 'pending')) return ended;
    } else if (greeting) {
      if (entry.phase !== 'pending' || typeof code !== 'string' || !/^CHAT-[A-F0-9]{8}$/.test(code)) return ended;
      const equal = crypto.timingSafeEqual(Buffer.from(entry.code || '0'.repeat(64)), Buffer.from(digest('email-code', handle, code)));
      if (!equal || !entry.code || sent.get(entry.recipient)?.latest !== entry.code) {
        if (++entry.attempts < 5) return { state: 'invalid' };
        close(handle);
        return ended;
      }
      // Consume before the first await. A webhook retry cannot grant a second session.
      redeemed = entry.code;
      delete entry.code;
      entry.phase = 'checking';
    } else if (op !== 'read' || entry.phase !== 'active' || !Number.isInteger(option) || option < 0 || option > 15) return ended;
    const phase = entry.phase;
    const customer = await lookup(phone, clock(), testNumber);
    if (sessions.get(handle) !== entry || entry.phase !== phase) return ended;
    if (!customer || subject(customer) !== entry.binding || entry.expires <= clock()) { close(handle); return ended; }
    if (challenge) return issue(handle, entry, customer, phone, email);
    const data = await details(customer, greeting ? 0 : option, clock());
    if (!valid(handle, entry)) return ended;
    if (greeting) {
      const issued = sent.get(entry.recipient);
      if (issued?.latest !== redeemed) { close(handle); return ended; }
      issued.consumed = true;
      entry.phase = 'active';
    }
    entry.expires = clock() + idleTimeout;
    return { state: 'active', expires: entry.expires, data };
  }
  return { command, prune };
}

// Only this directory is mounted read-only into the relay. The WAHA container
// cannot open this socket. No account lookup or chat read is exposed over HTTP.
function listenBanking(bank, dir = path.join(__dirname, '../logs/.channel-banking')) {
  if (!fs.existsSync(dir)) return;
  const meta = fs.lstatSync(dir);
  if (!meta.isDirectory() || meta.uid !== process.getuid() || (meta.mode & 0o077)) throw Error('Unsafe socket directory');
  const file = path.join(dir, 'bank.sock');
  const old = fs.lstatSync(file, { throwIfNoEntry: false });
  if (old && !old.isSocket()) throw Error('Unexpected socket path');
  if (old) fs.unlinkSync(file);
  const server = http.createServer({ requestTimeout: 5000 }, async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/') return res.writeHead(404).end();
    try {
      let data = '';
      for await (const chunk of req) {
        data += chunk;
        if (data.length > 1200) throw Error('Request too large');
      }
      const result = await bank.command(JSON.parse(data));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(result));
    } catch { res.writeHead(503).end(); }
  });
  const cleanup = setInterval(bank.prune, 60000);
  cleanup.unref();
  server.once('close', () => clearInterval(cleanup));
  server.on('error', () => { clearInterval(cleanup); console.warn('Private chat service unavailable'); });
  server.listen(file, () => fs.chmodSync(file, 0o600));
  return server;
}
module.exports = { createBanking, listenBanking };
