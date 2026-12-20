'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createBanking } = require('../services/whatsappBanking');
const { matches } = require('../services/whatsappAccounts');
const { resolveSender } = require('../../channel/banking');
const { choice, answer, labels } = require('../../channel/bankingMenu');
const { createChannel } = require('../../channel/whatsapp');

const customerPhone = '919000000001', otherPhone = '919000000002', linked = '12025550111';
const sender = customerPhone + '@c.us';
const user = { id: 'fixture', phone: '9000000001', email: 'sample@example.invalid', first_name: 'Asha' };
const account = { id: 'sample', balance: '1632.12', available_balance: '1212.34' };
const handle = () => crypto.randomBytes(32).toString('hex');
function fixture() {
  let now = Date.now(), customer = { user, account }, delivered = true;
  const mailbox = [], clock = () => now;
  const bank = createBanking({ clock, lookup: async phone => phone === customerPhone ? customer : null,
    mail: async (...values) => { mailbox.push(values); return { success: delivered }; },
  });
  const command = payload => bank.command({ phone: customerPhone, number: linked, published: true, ...payload });
  const verify = (id, code, fields) => command({ op: 'verify', handle: id, code, ...fields });
  async function challenge(request) {
    assert.equal((await command({ ...request, op: 'begin' })).state, 'email');
    return command({ ...request, op: 'email', email: user.email });
  }
  return { command, challenge, verify, mailbox, advance: ms => { now += ms; }, setCustomer: value => { customer = value; }, offline: () => { delivered = false; } };
}

test('registration matching distinguishes national and international numbers, never suffix matches', async () => {
  for (const [country, phone, international] of [
    ['India', '90000-00001', customerPhone], ['India', '+91 9000000001', customerPhone],
    ['Bhutan', '17123456', '97517123456'], ['Nepal', '9812345678', '9779812345678'],
    ['Bangladesh', '01712345678', '8801712345678'],
  ]) assert.equal(matches({ country, phone }, international), true);
  assert.equal(matches({ country: 'India', phone: '9000000001' }, '979000000001'), false);
  assert.equal(matches({ country: 'Nepal', phone: '9000000001' }, customerPhone), false);
  assert.equal(matches({ country: 'India', phone: '+9000000001' }, customerPhone), false);
  assert.equal(await resolveSender('9876543210@lid', async () => ({ lid: '9876543210@lid', pn: null })), null);
  assert.equal(await resolveSender('9876543210@lid', async () => ({ lid: '123@lid', pn: sender })), null);
  assert.equal(await resolveSender('9876543210@lid', async path => {
    assert.equal(path, '/default/lids/9876543210%40lid'); return { lid: '9876543210@lid', pn: sender };
  }), customerPhone);
});

test('one successful redemption, no OTP replay, no cross-account reads, rolling expiry and revocation on contact changes', async () => {
  const f = fixture();
  const req = { handle: handle(), phone: customerPhone };
  const start = await f.challenge(req);
  assert.equal(start.state, 'pending');
  assert.equal(f.mailbox[0][0], user.email);
  const code = f.mailbox[0][1];
  assert.match(code, /^CHAT-[0-9A-F]{8}$/);
  const read = changes => f.command({ ...req, op: 'read', option: 1, ...changes });
  assert.equal((await read()).state, 'ended');
  assert.equal((await f.command({ ...req, op: 'welcome' })).state, 'ended');
  assert.equal((await f.command({ ...req, op: 'resend' })).state, 'wait');
  const check = (changes, c = code) => f.verify(req.handle, c, changes);
  for (const changes of [{ phone: otherPhone }, { number: otherPhone }, { published: false }, { handle: handle() }]) {
    assert.equal((await check(changes)).state, 'ended');
  }
  assert.equal((await check({}, '123456')).state, 'ended');
  const results = await Promise.all([check(), check()]);
  assert.deepEqual(results.map(r => r.state), ['active', 'ended']);
  assert.deepEqual(results[0].data, { name: 'Asha' });
  assert.equal((await read()).data.available, '1212.34');
  assert.equal((await read({ phone: otherPhone })).state, 'ended');
  assert.equal((await read({ handle: handle() })).state, 'ended');
  assert.equal((await read({ option: '1' })).state, 'ended');
  f.advance(20 * 60000 - 1);
  assert.equal((await read()).state, 'active');
  f.advance(20 * 60000 - 1);
  assert.equal((await read({ option: 99 })).state, 'ended');
  f.advance(1);
  assert.equal((await read()).state, 'ended');
  req.handle = handle();
  await f.challenge(req);
  assert.equal((await check({}, f.mailbox[1][1])).state, 'active');
  f.setCustomer({ user: { ...user, email: 'changed@example.invalid' }, account });
  assert.equal((await read()).state, 'ended');
  f.setCustomer({ user, account });
  assert.equal((await read()).state, 'ended');
});

test('an unfinished read cannot renew a stopped or expired session', async () => {
  for (const cause of ['stop', 'expiry']) {
    let now = Date.now(), code, release, pending;
    const started = new Promise(resolve => { pending = resolve; });
    const bank = createBanking({
      clock: () => now, lookup: async () => ({ user, account }),
      mail: async (_, value) => { code = value; return { success: true }; },
      details: async (_, option) => {
        if (option === 0) return { name: user.first_name };
        pending();
        return new Promise(resolve => { release = resolve; });
      },
    });
    const req = { handle: handle(), phone: customerPhone, number: linked, published: true };
    await bank.command({ ...req, op: 'begin' });
    await bank.command({ ...req, op: 'email', email: user.email });
    await bank.command({ ...req, op: 'verify', code });
    const response = bank.command({ ...req, op: 'read', option: 1 });
    await started;
    if (cause === 'stop') await bank.command({ ...req, op: 'stop' });
    else now += 20 * 60_000;
    release({ balance: 500 });
    assert.deepEqual(await response, { state: 'ended' });
    assert.equal((await bank.command({ ...req, op: 'read', option: 0 })).state, 'ended');
  }
});

test('unknown senders have no challenge, failed delivery, reissue, expiry and limits fail closed', async () => {
  const f = fixture();
  const begin = async (phone = customerPhone) => {
    const id = handle();
    const result = await f.challenge({ phone, handle: id });
    assert.equal(result.state, 'pending');
    return { id, result };
  };
  assert.deepEqual(await f.command({ op: 'begin', handle: handle(), phone: otherPhone }), { state: 'unmatched' });
  assert.equal(f.mailbox.length, 0);
  const first = await begin();
  const wrong = f.mailbox[0][1] === 'CHAT-00000000' ? 'CHAT-11111111' : 'CHAT-00000000';
  for (let n = 0; n < 5; n++) assert.notEqual((await f.verify(first.id, wrong)).state, 'active');
  assert.equal((await f.verify(first.id, f.mailbox[0][1])).state, 'ended');
  f.advance(60000);
  const second = await begin();
  f.advance(60000);
  const third = await begin();
  assert.equal((await f.verify(second.id, f.mailbox[1][1])).state, 'ended');
  f.advance(300001);
  assert.equal((await f.verify(third.id, f.mailbox[2][1])).state, 'ended');
  f.offline();
  const fourth = await begin();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await f.verify(fourth.id, f.mailbox[3][1])).state, 'invalid');
  f.advance(60000);
  await begin();
  f.advance(60000);
  assert.equal((await f.challenge({ handle: handle() })).state, 'wait');
  assert.equal(f.mailbox.length, 5);
});

test('time-limited test sender is bound to the linked number and original contact without storing phone or email', t => {
  const { pairing, issue } = require('../services/whatsappPilot');
  const original = process.env.JWT_SECRET;
  process.env.JWT_SECRET = handle();
  t.after(() => { if (original == null) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = original; });
  const until = Date.now() + 120000;
  const config = issue(user, otherPhone, linked, until);
  const check = (tel, number, at = Date.now()) => pairing(tel, number, at, config);
  assert.ok(check(otherPhone, linked).matches(user));
  assert.ok(!check(otherPhone, linked).matches({ ...user, email: 'other@example.invalid' }));
  assert.equal(check(customerPhone, linked), null);
  assert.equal(check(otherPhone, customerPhone), null);
  assert.equal(check(otherPhone, linked, until), null);
  assert.ok([user.phone, user.email, otherPhone].every(value => !JSON.stringify(config).includes(value)));
});

async function chatFixture(t) {
  const secret = handle(), actor = handle(), sent = [], mail = [];
  let session, seq = 0, now = Date.now(), registered = true, business = linked;
  const clock = () => now;
  const bank = createBanking({ clock, lookup: async phone => registered && phone === customerPhone ? { user, account } : null,
    mail: async (address, code) => { mail.push(code); return { success: true }; },
  });
  const channel = createChannel({ secret, clock, bank: bank.command, database: ':memory:', call: async (api, method, data) => {
    if (method === 'DELETE') return session = null;
    if (api === '/sessions') session = { ...data, status: 'WORKING', me: { id: business + '@c.us' } };
    if (api === '/sendText') sent.push(data);
    if (api === '/default/lids/777777777%40lid') return { lid: '777777777@lid', pn: sender };
    return session;
  } });
  t.after(() => channel.close());
  const { invitation } = await channel.change('pair', actor);
  const from = '777777777@lid';
  async function send(body, source = from, target = session) {
    const raw = Buffer.from(JSON.stringify({ session: 'default', metadata: target.config.metadata, event: 'message', timestamp: now,
      me: target.me, payload: { from: source, fromMe: false, hasMedia: false, body, timestamp: now / 1000, id: String(++seq) } }));
    await channel.handle(raw, { 'x-webhook-hmac-algorithm': 'sha512', 'x-webhook-hmac': crypto.createHmac('sha512', secret).update(raw).digest('hex') });
    return sent.at(-1)?.text;
  }
  const begin = async greeting => {
    const count = mail.length;
    const prompt = await send(greeting);
    assert.match(prompt, /Enter your registered email/);
    assert.equal(mail.length, count);
    const instructions = await send(user.email);
    assert.match(instructions, /within 5 minutes/);
    return instructions;
  };
  return { send, begin, channel, actor, invitation, sent, mail, from,
    current: () => session, replace: async number => {
      assert.equal((await channel.change('unlink', actor)).state, 'OFFLINE');
      business = number;
      return channel.change('pair', actor);
    },
    advance: ms => { now += ms; }, register: value => { registered = value; } };
}

test('idle access expires exactly 20 minutes after the last successful request and HI starts fresh', async t => {
  const { send, begin, invitation, mail, advance } = await chatFixture(t);
  const prompt = await begin(invitation);
  assert.match(prompt, /within 5 minutes/);
  assert.match(await send(mail[0]), /20 minutes of inactivity/);
  advance(19 * 60000);
  assert.match(await send('1'), /1,212/);
  advance(19 * 60000);
  assert.match(await send('MENU'), /Welcome, Asha/);
  assert.equal(mail.length, 1);
  advance(20 * 60000 - 1);
  assert.doesNotMatch(await send('unknown'), /Asha|1,212/);
  advance(1);
  assert.match(await send('balance'), /session has ended/);
  assert.equal(mail.length, 1);
  assert.equal(await begin('Hi'), prompt);
  assert.equal(mail.length, 2);
  assert.equal(await send('balance'), prompt);
  assert.match(await send(mail[0]), /did not match/);
  assert.match(await send(mail[1]), /Welcome, Asha/);
  advance(35 * 60000);
  assert.equal(await begin('HI'), prompt);
  assert.equal(mail.length, 3);
  assert.equal(await send('1'), prompt);
});

test('STOP immediately invalidates access and pending codes, including a quick restart and HO STOP', async t => {
  const { send, begin, invitation, mail, sent, advance } = await chatFixture(t);
  const prompt = await begin(invitation);
  await send(mail[0]);
  assert.match(await send('Stop!'), /Chat ended.*HI/);
  const afterStop = sent.length;
  await send('1');
  await send(mail[0]);
  assert.equal(sent.length, afterStop);
  assert.equal(await begin('Hi'), prompt);
  assert.equal(mail.length, 2);
  assert.match(await send(mail[0]), /did not match/);
  assert.match(await send(mail[1]), /Welcome/);
  assert.match(await send('HO stop'), /Chat ended/);
  assert.equal(await begin('Hi'), prompt);
  assert.equal(mail.length, 3);
  await send('STOP');
  advance(61000);
  await begin('HI');
  assert.equal(mail.length, 4);
  assert.match(await send(mail[2]), /did not match/);
  assert.match(await send(mail[3]), /Welcome/);
});

test('private pilot ignores unsolicited HI and gives unknown invitees no email or details', async t => {
  const { send, begin, sent, mail, invitation, channel, actor } = await chatFixture(t);
  const unknown = otherPhone + '@c.us';
  assert.equal(await send('Hi', unknown), undefined);
  const prompt = await send(invitation, unknown);
  assert.equal(await send('1', unknown), prompt);
  assert.equal(mail.length, 0);
  assert.match(prompt, /couldn’t find an active account/);
  await begin(invitation);
  assert.equal(mail.length, 1);
  const before = sent.length;
  await send(mail[0], unknown);
  assert.equal(sent.length, before);
  assert.doesNotMatch(JSON.stringify(sent), /Asha|1,212|example.invalid/);
  await channel.change('publish', actor, linked);
  await channel.change('hide', actor);
  const count = sent.length;
  await send('hi');
  assert.equal(sent.length, count);
});

test('private signed invitation → email → welcome to original chat → balance, language, STOP and publish reset', async t => {
  const { send, begin, sent, channel, actor, invitation, from, mail, advance, register } = await chatFixture(t);
  await send('hi');
  assert.equal(sent.length, 0);
  const prompt = await begin(invitation);
  assert.match(prompt, /CHAT-/);
  assert.doesNotMatch(prompt, /https?:/);
  assert.equal(await send('balance'), prompt);
  assert.equal(await send('123456'), prompt);
  assert.equal(mail.length, 1);
  assert.doesNotMatch(JSON.stringify(sent), /Asha|1212|example.invalid/);
  await send(mail[0].toLowerCase());
  assert.ok(!sent.at(-1).text.includes(mail[0]));
  assert.match(sent.at(-1).text, /Welcome, Asha/);
  assert.equal(sent.at(-1).chatId, from);
  assert.match(await send('1'), /\$1,212.34/);
  await send('HINDI');
  assert.match(await send('बैलेंस'), /उपलब्ध/);
  await send('1', otherPhone + '@c.us');
  assert.equal(sent.at(-1).chatId, from);
  await send('STOP');
  const count = sent.length;
  await send('balance');
  assert.equal(sent.length, count);
  advance(62000);
  await begin(invitation);
  await send('STOP');
  assert.match(await send(mail.at(-1)), /Chat ended/);
  advance(62000);
  await begin(invitation);
  register(false);
  assert.doesNotMatch(await send(mail.at(-1)), /Welcome/);
  register(true);
  advance(62000);
  await begin(invitation);
  await channel.change('publish', actor, linked);
  assert.doesNotMatch(await send(mail.at(-1)), /Welcome/);
  assert.match(await send('hi'), /registered email/);
  assert.doesNotMatch(await send('1'), /1,212|Asha|verify#/);
});

test('published HI checks the sender, then the registered email, then one single-purpose code', async t => {
  const { send, sent, mail, channel, actor, advance } = await chatFixture(t);
  assert.equal((await channel.change('publish', actor, linked)).published, true);
  const unknown = otherPhone + '@c.us';
  assert.match(await send('HI', unknown), /couldn’t find an active account/);
  const count = sent.length;
  for (const text of ['1', user.email, 'RESEND', 'CHAT-01020304']) await send(text, unknown);
  assert.equal(sent.length, count);
  const prompt = await send('Hi Alister');
  assert.match(prompt, /Enter your registered email/);
  for (const text of ['balance', '123456', 'CHAT-01020304', 'RESEND', 'sample @example.invalid']) {
    assert.equal(await send(text), prompt);
  }
  assert.match(await send('someone@example.invalid'), /doesn’t match/);
  assert.equal(mail.length, 0);
  const instructions = await send(' ' + user.email.toUpperCase() + ' ');
  assert.match(instructions, /Check your email/);
  assert.equal(await send('RESEND'), instructions);
  assert.equal(await send('1'), instructions);
  assert.equal(mail.length, 1);
  assert.doesNotMatch(JSON.stringify(sent), /Asha|1,212|example.invalid/);
  advance(60000);
  assert.equal(await send('RESEND'), instructions);
  assert.equal(mail.length, 2);
  assert.match(await send(mail[0]), /did not match/);
  assert.match(await send(mail[1]), /Email verified\.\n\*Welcome, Asha/);
  assert.match(await send('1'), /1,212/);
  assert.match(await send('STOP'), /Chat ended/);
  assert.equal(await send('HI'), prompt);
  assert.equal(mail.length, 2);
});

test('email guessing is limited across STOP and HI and never sends to a typed destination', async () => {
  const f = fixture();
  for (let i = 1; i <= 5; i++) {
    const id = handle();
    assert.equal((await f.command({ op: 'begin', handle: id })).state, 'email');
    assert.equal((await f.command({ op: 'resend', handle: id })).state, 'ended');
    assert.equal((await f.command({ op: 'email', handle: id, email: 'wrong@example.invalid' })).state,
      i < 5 ? 'mismatch' : 'locked');
    await f.command({ op: 'stop', handle: id });
  }
  assert.equal((await f.command({ op: 'begin', handle: handle() })).state, 'locked');
  assert.equal(f.mailbox.length, 0);
  f.advance(15 * 60_000);
  const id = handle();
  assert.equal((await f.command({ op: 'begin', handle: id })).state, 'email');
  f.advance(5 * 60_000);
  assert.equal((await f.command({ op: 'email', handle: id, email: user.email })).state, 'ended');
  assert.equal(f.mailbox.length, 0);
  await f.challenge({ handle: handle() });
  assert.equal(f.mailbox[0][0], user.email);
});

test('changing the linked phone drops prior contacts, pending codes and signed messages, then works on the new number', async t => {
  const { channel, actor, send, sent, begin, current, replace, mail, advance } = await chatFixture(t);
  await channel.change('publish', actor, linked);
  const prior = current();
  await begin('HI');
  assert.match(await send(mail[0]), /Welcome, Asha/);
  assert.match(await send('1'), /1,212/);
  const second = '12025550112';
  const secondLink = await replace(second);
  assert.equal(secondLink.published, false);
  assert.equal((await channel.change('publish', actor, linked)).conflict, true);
  assert.equal((await channel.change('publish', actor, second)).published, true);
  const count = sent.length;
  await send('1');
  await send('Hi', undefined, prior);
  assert.equal(sent.length, count);
  await begin('Hi Alister');
  const third = '12025550113';
  const thirdLink = await replace(third);
  assert.notEqual(secondLink.invitation, thirdLink.invitation);
  assert.equal((await channel.change('publish', actor, third)).number, third);
  advance(61_000);
  assert.match(await send('Hi'), /registered email/);
  assert.match(await send(mail[1]), /registered email/);
  await send(user.email);
  assert.match(await send(mail[1]), /did not match/);
  assert.match(await send(mail[2]), /Welcome, Asha/);
  assert.match(await send('balance'), /1,212/);
});

test('all 16 verified choices and aliases in both languages have bounded responses and calculators', () => {
  assert.equal(labels.length, 16);
  const data = { recent: [], credits: 300, debits: 30, spent: 1, received: 1, available: 30, balance: 30, limit: 1,
    pending: 0, status: 'pending', open: 0, rate: 4, payees: 2, type: 'current', twoFactor: false };
  for (const [i, names] of labels.entries()) {
    for (const hi of [false, true]) {
      assert.equal(choice(String(i + 1)), i + 1);
      assert.equal(choice(names[Number(hi)].toLowerCase()), i + 1);
      const response = answer(i + 1, data, hi, String(i + 1));
      assert.ok(response.includes(names[Number(hi)]) && response.includes('STOP'));
      assert.doesNotMatch(response, /undefined|NaN|null/);
    }
  }
  assert.equal(choice('mini statement'), 2);
  assert.match(answer(8, {}, false, 'emi 1200 0 12'), /\$100.00/);
  assert.match(answer(15, {}, false, 'sip 100 0 12'), /\$1,200.00/);
  assert.match(answer(8, {}, false, 'emi 10000 8 24'), /\$452.27/);
  assert.doesNotMatch(answer(8, {}, false, 'emi 100000000000000 80 800'), /100000000000000/);
});
