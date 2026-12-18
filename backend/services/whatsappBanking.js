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

// The private pilot runs on one API process. Restarting either side discards access.
// No token from this service is valid for NetBanking, password resets or transfers.
function createBanking({ clock = Date.now, lookup = accounts.lookup, details = accounts.details,
  mail = sendWhatsAppCode } = {}) {
  const secret = crypto.randomBytes(32);
  const digest = (...values) => crypto.createHmac('sha256', secret).update(JSON.stringify(values)).digest('hex');
  const subject = ({ user, account }) => digest('account', user.id, user.email, user.phone, account.id);
  const sessions = new Map(), sent = new Map();
  const close = handle => sessions.delete(handle);
  function prune() {
    const now = clock();
    for (const [handle, entry] of sessions) if (entry.expires <= now) close(handle);
    for (const [id, { times }] of sent) {
      while (times.length && times[0] <= now - 86400000) times.shift();
      if (!times.length) sent.delete(id);
    }
  }

  async function begin(handle, phone, sender, number) {
    prune();
    if (sessions.has(handle) || sessions.size >= 500 || sent.size >= 4000) return ended;
    const now = clock(), { times = [], consumed = false } = sent.get(sender) || {};
    // A verified customer can sign out and immediately start again. Pending or
    // abandoned challenges still have a resend cooldown. All sends count toward the caps.
    if ((!consumed && times.at(-1) > now - COOLDOWN_MS) || times.filter(t => t > now - 3600000).length >= HOURLY_MAX ||
        times.length >= DAILY_MAX) return { state: 'wait' };
    // Reserve first to serialize aliases for the same number. Unknown senders receive
    // the same prompt, timing and limits. Only a valid account gets mail.
    times.push(now);
    sent.set(sender, { times, consumed: false });
    for (const [old, session] of sessions) if (session.sender === sender) close(old);
    const entry = { sender, phase: 'pending', attempts: 0, expires: now + codeLifetime };
    sessions.set(handle, entry);
    // Never accept bare digits or send a bank login/transfer code through WAHA.
    const code = 'CHAT-' + crypto.randomBytes(4).toString('hex').toUpperCase();
    const customer = await lookup(phone, now, number);
    if (sessions.get(handle) !== entry || entry.expires <= clock()) return ended;
    if (customer) {
      entry.binding = subject(customer);
      entry.code = digest('email-code', handle, code);
      // SMTP latency and delivery errors must never disclose whether the phone matched.
      Promise.resolve().then(() => mail(customer.user.email, code, phone.slice(-4))).then(result => {
        if (!result?.success) entry.code = null;
      }).catch(() => { entry.code = null; });
    }
    return { state: 'pending', expires: entry.expires };
  }

  async function command({ op, handle, phone, option, number, code }) {
    if (op === 'stop' && key(handle)) { close(handle); return ended; }
    if (typeof phone !== 'string' || !/^[1-9]\d{6,14}$/.test(phone) || typeof number !== 'string' ||
        !/^[1-9]\d{6,14}$/.test(number) || phone === number) return ended;
    if (op === 'admit') return { allowed: !!pairing(phone, number, clock()) };
    if (!key(handle)) return ended;
    const sender = digest('phone', phone, number);
    if (op === 'begin') return begin(handle, phone, sender, number);
    const entry = sessions.get(handle);
    if (!entry || entry.sender !== sender) return ended;
    if (entry.expires <= clock()) { close(handle); return ended; }
    const greeting = op === 'verify';
    if (greeting) {
      if (entry.phase !== 'pending' || typeof code !== 'string' || !/^CHAT-[A-F0-9]{8}$/.test(code)) return ended;
      const equal = crypto.timingSafeEqual(Buffer.from(entry.code || '0'.repeat(64)), Buffer.from(digest('email-code', handle, code)));
      if (!equal || !entry.code) {
        if (++entry.attempts < 5) return { state: 'invalid' };
        close(handle);
        return ended;
      }
      // Consume before the first await. A webhook retry cannot grant a second session.
      delete entry.code;
      entry.phase = 'checking';
    } else if (op !== 'read' || entry.phase !== 'active' || !Number.isInteger(option) || option < 0 || option > 15) return ended;
    const customer = await lookup(phone, clock(), number);
    if (sessions.get(handle) !== entry) return ended;
    if (!customer || subject(customer) !== entry.binding || entry.expires <= clock()) { close(handle); return ended; }
    const data = await details(customer, greeting ? 0 : option, clock());
    if (sessions.get(handle) !== entry) return ended;
    const now = clock();
    if (entry.expires <= now) { close(handle); return ended; }
    if (greeting) {
      entry.phase = 'active';
      sent.get(sender).consumed = true;
    }
    // Only a successful verification or a validated, customer-initiated menu
    // request renews access. Cleanup, malformed messages and retries cannot.
    entry.expires = now + idleTimeout;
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
        if (data.length > 512) throw Error('Request too large');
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
