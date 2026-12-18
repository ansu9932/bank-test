'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createChannel, createClient, numberOf, verifySignature } = require('../whatsapp');
const { reply, services } = require('../menu');

const secret = 'sample-'.repeat(8);
const actor = 'a'.repeat(64);
const number = '12025550136';
const from = '12025550135@c.us';
const me = { id: number + '@c.us', lid: '5544443333@lid' };
const sign = data => ({
  'x-webhook-hmac-algorithm': 'sha512', 'x-webhook-hmac': crypto.createHmac('sha512', secret).update(data).digest('hex'),
});
async function fixture(t, database = ':memory:') {
  let time = Date.now(), session = null, i = 0, fails = false;
  const sent = [];
  const call = async (path, method, body) => {
    if (path === '/sessions/default' && method === 'DELETE') return session = null;
    if (path === '/sessions/default') return session;
    if (path === '/sessions') {
      assert.equal(body.config.webhooks[0].hmac.key, secret);
      assert.deepEqual(body.config.webhooks[0].events, ['message']);
      assert.ok(Object.values(body.config.gows.storage).every(v => v === false));
      session = { ...body, status: 'SCAN_QR_CODE' };
    } else if (path === '/default/auth/qr') return 'test-qr';
    else if (path === '/sendText') {
      assert.equal(method, 'POST');
      assert.equal(body.linkPreview, false);
      sent.push(body);
      if (fails) throw Error('timeout');
    } else assert.fail(path);
  };
  const channel = createChannel({ call, secret, database, clock: () => time });
  t.after(() => channel.close());
  const send = (body, changes, top) => {
    const raw = Buffer.from(JSON.stringify({ session: 'default', timestamp: time, metadata: session.config.metadata,
      event: 'message', me, payload: { timestamp: time / 1000, from, fromMe: false,
        hasMedia: false, body, id: 'id-' + (++i), ...changes }, ...top }));
    return channel.handle(raw, sign(raw));
  };
  const change = (action, n) => channel.change(action, actor, n);
  const qr = await change('pair');
  function connect() { session.status = 'WORKING'; session.me = me; return channel.status(actor); }
  return { channel, send, sent, change, qr, connect, session, advance: ms => { time += ms; }, fail: () => { fails = true; } };
}

test('accept the documented WAHA HMAC vector and reject tampered bytes, missing auth and algorithm changes', () => {
  const raw = Buffer.from('{"event":"message","session":"default","engine":"WEBJS"}');
  const headers = { 'x-webhook-hmac-algorithm': 'sha512', 'x-webhook-hmac':
    '208f8a55dde9e05519e898b10b89bf0d0b3b0fdf11fdbf09b6b90476301b98d8097c462b2b17a6ce93b6b47a136cf2e78a33a63f6752c2c1631777076153fa89' };
  assert.ok(verifySignature(headers, raw, 'my-secret-key'));
  assert.ok(!verifySignature(headers, Buffer.concat([raw, Buffer.from(' ')]), 'my-secret-key'));
  assert.ok(!verifySignature({}, raw, secret));
  assert.ok(!verifySignature({ ...headers, 'x-webhook-hmac-algorithm': 'sha256' }, raw, 'my-secret-key'));
});

test('QR is session-bound, short lived, and invisible publicly', async t => {
  const { qr, channel, advance, connect, change } = await fixture(t);
  assert.equal(qr.qr, 'test-qr');
  assert.equal((await channel.status('other', true)).qr, undefined);
  assert.equal((await channel.status(null, true)).qr, undefined);
  advance(121000);
  assert.equal((await channel.status(actor, true)).qr, undefined);
  assert.equal((await change('pair')).qr, 'test-qr');
  const linked = await connect();
  assert.equal(linked.number, number);
  assert.equal(linked.published, false);
  assert.ok(linked.invitation);
  assert.equal((await channel.status(null)).invitation, undefined);
  assert.equal((await change('pair')).conflict, true);
  assert.equal((await change('publish', '999999999')).conflict, true);
  assert.equal((await change('publish', number)).published, true);
  assert.equal((await change('unlink')).state, 'OFFLINE');
});

test('private invitation opts in one chat, language sticks, STOP and idle expiration revoke access', async t => {
  const { connect, send, sent, advance } = await fixture(t);
  const { invitation } = await connect();
  await send('hi');
  await send('1');
  assert.equal(sent.length, 0);
  await send(invitation);
  assert.match(sent[0].text, /Automated WhatsApp guide/);
  await send('HINDI');
  await send('2');
  assert.match(sent[2].text, /लेनदेन/);
  await send('1', { from: '12345678@lid' });
  await send('STOP');
  await send('menu');
  assert.equal(sent.length, 4);
  await send(invitation);
  advance(1801000);
  await send('cards');
  assert.equal(sent.length, 5);
});

test('ignore groups, broadcasts, self, stale, malformed, media, wrong session and wrong linked account', async t => {
  const { send, sent, connect, change, channel } = await fixture(t);
  await connect();
  await change('publish', number);
  for (const data of [{ from: '123123123@g.us' }, { from: 'status@broadcast' }, { from: me.id }, { from: me.lid },
    { fromMe: true }, { fromMe: undefined }, { timestamp: 1234 }, { hasMedia: true }, { media: {} },
    { body: 'x'.repeat(100) }, { id: '' }]) await send('Hi', data);
  for (const top of [{ session: 'other' }, { timestamp: 123 }, { metadata: {} }, { me: { id: from } },
    { event: 'message.any' }]) await send('Hi', {}, top);
  assert.equal(await channel.handle(Buffer.from('{}'), {}), 401);
  assert.equal(sent.length, 0);
});

test('public chat replies once even on concurrent retry, rejects replay on timeout, limits send rate', async t => {
  const { send, sent, connect, change, fail, channel } = await fixture(t);
  await connect();
  await change('publish', number);
  const msg = { from: '12345678@lid', id: 'unique' };
  await Promise.all([send('Hi Alister', msg), send('Hi Alister', msg)]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].chatId, msg.from);
  await send('hi');
  await send('123456');
  assert.ok(!sent.at(-1).text.includes('123456'));
  fail();
  assert.equal(await send('2', { id: 'uncertain' }), 502);
  await send('2', { id: 'uncertain' });
  assert.equal(channel.stats.failures, 1);
  for (let j = 0; j < 17; j++) await send('1');
  assert.equal(sent.length, 16);
});

test('hiding stops previous chats, account identity changes never inherit publication', async t => {
  const { send, sent, connect, change, session, channel } = await fixture(t);
  await connect();
  await change('publish', number);
  await send('hi');
  await change('hide');
  await send('2');
  await send('hi');
  assert.equal(sent.length, 1);
  await change('publish', number);
  session.me = { id: '12025550133@c.us' };
  assert.equal((await channel.status(null)).published, false);
  await send('hi');
  assert.equal(sent.length, 1);
  assert.equal(numberOf({ id: '9123456789@lid' }), null);
  assert.equal(numberOf({ id: '9123456789@lid', jid: number + ':8@s.whatsapp.net' }), number);
  assert.equal(numberOf({ id: '12025550134@c.us', jid: number + ':8@s.whatsapp.net' }), null);
});

test('15 topics in both languages link only to fixed, non-tokenized project routes', () => {
  assert.equal(services.length, 15);
  for (const [i, service] of services.entries()) {
    for (const language of ['hi', 'en']) {
      const text = reply(String(i + 1), language);
      assert.ok(text.includes('https://alisterbank.online' + service[2]));
      assert.ok(!text.includes('?token='));
      assert.equal(reply(service[5].split('|')[0], language), text);
    }
  }
  assert.ok(!reply('https://example.org').includes('example.org'));
});

test('WAHA client uses fixed loopback API, rejects redirects and requires a PNG payload', async () => {
  const api = createClient('test-key', async (url, params) => {
    assert.ok(url.startsWith('http://127.0.0.1:3000/api/'));
    assert.equal(params.redirect, 'error');
    assert.equal(params.headers['X-Api-Key'], 'test-key');
    return new Response('<svg onload="bad()"/>', { status: url.endsWith('qr') ? 200 : 404 });
  });
  assert.equal(await api('/sessions/default'), null);
  await assert.rejects(api('/default/auth/qr'), /Invalid QR/);
  await assert.rejects(api('/sessions/default', 'DELETE'), /Channel request failed/);
});

test('rapid menu choices and STOP are processed in order, concurrent requests stay bounded', async t => {
  const { connect, send, sent, change } = await fixture(t);
  await connect();
  await change('publish', number);
  await Promise.all(['hi', 'hindi', '1', 'stop', '2'].map(body => send(body)));
  assert.equal(sent.length, 4);
  assert.match(sent[2].text, /शेष राशि/);
  await Promise.all(Array.from({ length: 25 }, () => send('Hi')));
  assert.equal(sent.length, 15);
});
