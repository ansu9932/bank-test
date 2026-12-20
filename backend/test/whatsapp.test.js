const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const express = require('express');
const { createChannel } = require('../../channel/whatsapp');
const { servers } = require('../../channel/server');
const { AdminUser, AdminDevice, AuditLog } = require('../models');
const { generateAdminToken } = require('../middleware/auth');
const { publicLink } = require('../controllers/whatsappController');

test('approved super-admin alone can pair, preview and expose a confirmed number through private IPC', async t => {
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-'));
  const socket = path.join(dir, 'channel.sock');
  process.env.CHANNEL_SOCKET = socket;
  const logs = [];
  t.mock.method(AdminUser, 'findByPk', async id => ({ is_active: true, id, role: id === 'root' ? 'super_admin' : 'admin' }));
  t.mock.method(AdminDevice, 'findOne', async ({ where }) => ({
    device_id: where.device_id, allow_ip_roaming: true, status: where.device_id === 'denied' ? 'revoked' : 'approved',
    phone_login_key: where.device_id === 'phone' ? 'mock-public-key' : null, phone_admin_id: 'root',
  }));
  t.mock.method(AuditLog, 'create', async obj => logs.push(obj));
  let session;
  const channel = createChannel({ database: ':memory:', secret: crypto.randomBytes(32).toString('hex'),
    call: async (api, method, body) => {
      if (api === '/sessions') session = { ...body, status: 'SCAN_QR_CODE' };
      if (api === '/default/auth/qr') return 'fake-qr';
      if (method === 'DELETE') session = null;
      return session;
    } });
  const { control } = servers(channel);
  control.listen(socket);
  await once(control, 'listening');
  const app = express();
  app.use(express.json());
  app.use('/admin', require('../routes/admin'));
  app.get('/whatsapp', publicLink);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    control.close();
    channel.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const url = 'http://127.0.0.1:' + server.address().port;
  const token = generateAdminToken('root', 'approved1');
  const call = async (endpoint, auth = token, body) => {
    const res = await fetch(url + endpoint, { method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(auth ? { authorization: 'Bearer ' + auth } : {}) },
      body: body && JSON.stringify(body) });
    return { status: res.status, data: (await res.json()).data };
  };
  const base = '/admin/whatsapp';
  const publicStart = async () => {
    const r = await fetch(url + '/whatsapp?start=1&number=12025550100', { redirect: 'manual' });
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    return r.headers.get('location');
  };
  const unavailable = 'https://alisterbank.online/contact';
  assert.equal((await call(base, null)).status, 401);
  assert.equal((await call(base, generateAdminToken('root', 'denied'))).status, 401);
  assert.equal((await call(base + '/pair', generateAdminToken('root', 'phone', true), {})).status, 403);
  assert.equal((await call(base + '/pair', generateAdminToken('staff', 'approved1'), {})).status, 403);
  assert.equal(session, undefined);
  const preview = (await call(base + '/preview')).data;
  assert.equal(preview.length, 17);
  assert.match(preview[0].steps[0].en, /registered email/);
  assert.match(preview[0].steps[2].en, /couldn’t find an active account/);
  assert.equal((await call(base + '/pair', token, {})).data.qr, 'fake-qr');
  assert.equal((await call(base, generateAdminToken('root', 'approved2'))).data.qr, undefined);
  assert.deepEqual((await call('/whatsapp', null)).data, { number: null });
  const number = '12025550119';
  session.status = 'WORKING';
  session.me = { id: number + '@c.us' };
  const { invitation } = (await call(base)).data;
  assert.ok(invitation);
  assert.deepEqual((await call('/whatsapp', null)).data, { number: null });
  assert.equal((await call(base + '/publish', token, { number: 'attacker.example' })).status, 422);
  assert.equal((await call(base + '/publish', token, { number: '12025550118' })).status, 409);
  assert.equal((await call(base + '/publish', token, { number })).data.published, true);
  assert.deepEqual((await call('/whatsapp', null)).data, { number });
  assert.equal(await publicStart(), 'https://wa.me/' + number + '?text=Hi%20Alister');
  await call(base + '/hide', token, {});
  assert.equal(await publicStart(), unavailable);
  assert.deepEqual((await call('/whatsapp', null)).data, { number: null });
  assert.equal((await call(base + '/unlink', token, {})).data.state, 'OFFLINE');
  assert.deepEqual(logs.map(x => x.action), ['WHATSAPP_PAIR', 'WHATSAPP_PUBLISH', 'WHATSAPP_PUBLISH', 'WHATSAPP_HIDE', 'WHATSAPP_UNLINK']);
  for (const secret of [number, 'fake-qr', token, invitation]) assert.ok(!JSON.stringify(logs).includes(secret));
  await call(base + '/pair', token, {});
  const next = '12025550120';
  session.status = 'WORKING';
  session.me = { id: next + '@c.us' };
  assert.equal(await publicStart(), unavailable);
  assert.equal((await call(base + '/publish', token, { number: next })).data.published, true);
  assert.equal(await publicStart(), 'https://wa.me/' + next + '?text=Hi%20Alister');
  control.close();
  assert.deepEqual((await call('/whatsapp', null)).data, { number: null });
  assert.equal(await publicStart(), unavailable);
});
