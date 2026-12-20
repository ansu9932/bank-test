'use strict';

const fs = require('node:fs');
const http = require('node:http');
const { createChannel, createClient } = require('./whatsapp');
const { bankClient } = require('./banking');
const { labels, answer, emailPrompt, unmatched, instructions } = require('./bankingMenu');
const { reply, services } = require('./menu');

// Synthetic values only, even when the preview is opened by an authenticated admin.
const sample = { name: 'Sam', balance: 200, available: 200, recent: [
  { date: '2026-01-05', type: 'debit', status: 'success', amount: 25 },
  { date: '2026-01-01', type: 'credit', status: 'success', amount: 225 },
], credits: 225, debits: 25, received: 1, spent: 1, rate: 3, limit: 100, pending: 0, open: 0,
  payees: 2, status: 'issued', type: 'savings', twoFactor: true,
  count: 1, loans: [{ ref: 'LN-SAMPLE', type: 'personal', status: 'active', amount: 1000000,
    bps: 1099, outstanding: 920782, emi: 88376, last: '2026-02-05', lastAmount: 88376,
    next: '2026-03-05', nextDue: 88376, due: 0, overdue: 0, returns: 0 }] };
const preview = ['Menu', ...services.map(s => s[0]), 'Loan summary'].map((label, i) => ({
  label, en: reply(String(i)), hi: reply(String(i), 'hi'),
  verified: { label: i ? labels[i - 1][0] : 'Welcome', en: answer(i, sample, false, String(i)), hi: answer(i, sample, true, String(i)) },
}));
preview[0].steps = [
  ['Registered number', 'HI', emailPrompt],
  ['Matching email', 'name@example.com', instructions],
  ['Unregistered number', 'HI', unmatched],
].map(([label, message, prompt]) => ({ label, message, en: prompt(false), hi: prompt(true) }));

async function read(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Error('Request too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function servers(channel) {
  const receiver = http.createServer({ requestTimeout: 8000 }, async (req, res) => {
    if (req.url !== '/message' || req.method !== 'POST') return res.writeHead(404).end();
    try {
      const code = await channel.handle(await read(req, 128 * 1024), req.headers);
      res.writeHead(code).end();
    } catch { res.writeHead(503).end(); }
  });

  // Only the bank API can open this owner-only Unix socket. WAHA never mounts it.
  const control = http.createServer({ requestTimeout: 8000 }, async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method !== 'POST' || req.url !== '/') return res.writeHead(404).end();
    try {
      const { action, actor, number } = JSON.parse(await read(req, 1024));
      if (action === 'public') {
        const state = await channel.status(null);
        return res.end(JSON.stringify({ number: state.published ? state.number : null }));
      }
      if (!/^[a-f0-9]{64}$/.test(actor)) return res.writeHead(403).end();
      if (action === 'preview') return res.end(JSON.stringify(preview));
      const state = action === 'status' ? await channel.status(actor, true) : await channel.change(action, actor, number);
      res.end(JSON.stringify({ ...state, stats: channel.stats }));
    } catch { res.writeHead(503).end(); }
  });
  return { receiver, control };
}

if (require.main === module) {
  process.umask(0o077);
  const { CHANNEL_TOKEN, CHANNEL_HMAC } = process.env;
  if (!CHANNEL_TOKEN || CHANNEL_TOKEN.length < 32 || CHANNEL_TOKEN === CHANNEL_HMAC) throw Error('Invalid channel configuration');
  const channel = createChannel({
    call: createClient(CHANNEL_TOKEN), bank: bankClient(), secret: CHANNEL_HMAC, database: '/state/relay.sqlite',
  });
  const { receiver, control } = servers(channel);
  const path = '/run/control/channel.sock';
  fs.rmSync(path, { force: true });
  control.listen(path);
  receiver.listen(3091, '127.0.0.1');
}
module.exports = { servers };
