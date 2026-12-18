'use strict';

const fs = require('node:fs');
const http = require('node:http');
const { createChannel, createClient } = require('./whatsapp');
const { reply, services } = require('./menu');

const preview = ['Menu', ...services.map(s => s[0])].map((label, i) => ({
  label, en: reply(String(i)), hi: reply(String(i), 'hi'),
}));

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
    call: createClient(CHANNEL_TOKEN), secret: CHANNEL_HMAC, database: '/state/relay.sqlite',
  });
  const { receiver, control } = servers(channel);
  const path = '/run/control/channel.sock';
  fs.rmSync(path, { force: true });
  control.listen(path);
  receiver.listen(3091, '127.0.0.1');
}
module.exports = { servers };
