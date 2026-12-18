const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, createHash, sign } = require('node:crypto');
const { Op } = require('sequelize');
const AdminDevice = require('../models/AdminDevice');
const { enrollment, verifyPhoneRequest } = require('../services/adminPhone');
const { isAdminDeviceNetworkAllowed } = require('../middleware/ipWhitelist');

const sha = value => createHash('sha256').update(value).digest('hex');
const pair = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });
const login = pair(), action = pair();
const encode = key => key.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const loginKey = encode(login), actionKey = encode(action);
const deviceId = 'ios-' + sha(loginKey + actionKey);
const phone = { id: 'test', ...enrollment({ deviceId, loginKey, actionKey }), phone_admin_id: 'admin',
  status: 'approved', allow_ip_roaming: true };

function request(key = action, time = Date.now(), token = 'session') {
  const originalUrl = token ? '/api/admin/users/example/freeze' : '/api/admin/phone-session';
  const rawBody = Buffer.from(JSON.stringify(token ? { action: 'freeze' } : { deviceId }));
  const message = ['alister-admin-v1', time, 'POST', originalUrl, sha(token || ''), sha(rawBody)].join('\n');
  const signature = sign('sha256', Buffer.from(message), key.privateKey).toString('base64');
  return { method: 'POST', originalUrl, rawBody, headers: { 'x-admin-time': String(time),
    'x-admin-signature': signature }, is: () => false };
}

test('reference binds both keys, with no change for browser IDs', () => {
  assert.equal(phone.phone_login_key, loginKey);
  assert.equal(enrollment({ deviceId, loginKey, actionKey: encode(pair()) }), null);
  assert.equal(enrollment({ deviceId }), null);
  assert.equal(enrollment({ deviceId, loginKey, actionKey: loginKey }), null);
  assert.deepEqual(enrollment({ deviceId: 'a-browser-identifier' }), {});
  for (const ip of ['192.0.2.4', '2001:db8::1']) {
    assert.ok(isAdminDeviceNetworkAllowed(phone, ip));
    assert.ok(!isAdminDeviceNetworkAllowed({ ...phone, status: 'revoked' }, ip));
  }
});
test('a verified signature can only be consumed once by an approved linked device', async t => {
  let clock = 0;
  t.mock.method(AdminDevice, 'update', async (change, { where }) => {
    assert.equal(where.id, phone.id);
    assert.equal(where.phone_admin_id, phone.phone_admin_id);
    assert.equal(where.status, 'approved');
    if (clock >= where.phone_clock[Op.lt]) return [0];
    clock = change.phone_clock;
    return [1];
  });
  const now = Date.now();
  assert.ok(await verifyPhoneRequest(request(login, now - 1, null), phone, null));
  const req = request(action, now);
  const results = await Promise.all([1, 2].map(() => verifyPhoneRequest(req, phone, 'session')));
  assert.deepEqual(results.sort(), [false, true]);
});
test('rejects changes without the right key, session, payload, path and time', async t => {
  const update = t.mock.method(AdminDevice, 'update', async () => [1]);
  const req = request();
  for (const bad of [request(login), request(pair()), request(action, Date.now() - 100000),
    { ...req, headers: {} }, { ...req, method: 'DELETE' }, { ...req, rawBody: Buffer.from('{}') },
    { ...req, originalUrl: '/api/admin/users/another/freeze' }]) {
    assert.equal(await verifyPhoneRequest(bad, phone, 'session'), false);
  }
  assert.equal(await verifyPhoneRequest(req, phone, 'other session'), false);
  assert.equal(await verifyPhoneRequest(req, { ...phone, phone_admin_id: null }, 'session'), false);
  assert.equal(update.mock.callCount(), 0);
});

test('browser approval flags cannot re-bind a paired phone to an IP', async t => {
  const db = require('../models');
  const audit = require('../middleware/auditLogger');
  t.mock.method(audit, 'createAuditLog', async () => {});
  const { approveAdminDevice } = require('../controllers/adminController');
  const device = { ...phone, async update(values) { Object.assign(this, values); } };
  t.mock.method(db.sequelize, 'transaction', cb => cb({ LOCK: { UPDATE: true } }));
  t.mock.method(db.AdminDevice, 'findByPk', async () => device);
  const req = { body: { ipAddress: '192.0.2.50', allowIpRoaming: false },
    params: { id: device.id }, admin: { id: 'admin' } };
  const res = { status(code) { this.code = code; return this; }, json() {} };
  await approveAdminDevice(req, res);
  assert.equal(res.code, 200);
  assert.equal(device.allow_ip_roaming, true);
  assert.equal(device.approved_ip, null);
  device.phone_login_key = null;
  device.ip_address = req.body.ipAddress;
  await approveAdminDevice(req, res);
  assert.equal(res.code, 200);
  assert.equal(device.allow_ip_roaming, false);
  assert.equal(device.approved_ip, req.body.ipAddress);
});

test('Android references require both keys, explicit linking and a valid signature', async t => {
  const androidId = 'and-' + sha(loginKey + actionKey);
  const keys = enrollment({ deviceId: androidId, loginKey, actionKey });
  assert.equal(keys.label, 'Alister Admin on Android');
  assert.equal(enrollment({ deviceId: androidId }), null);
  assert.equal(enrollment({ deviceId: androidId, loginKey, actionKey: encode(pair()) }), null);
  assert.equal(enrollment({ deviceId: 'web-' + sha(loginKey + actionKey), loginKey, actionKey }), null);
  const android = { ...phone, ...keys, device_id: androidId };
  assert.equal(await verifyPhoneRequest(request(), { ...android, phone_admin_id: null }, 'session'), false);
  t.mock.method(AdminDevice, 'update', async () => [1]);
  assert.equal(await verifyPhoneRequest(request(login), android, 'session'), false);
  assert.equal(await verifyPhoneRequest(request(), android, 'session'), true);
});

test('user deletion requires a fresh PIN plus Face ID proof from the linked iPhone', async t => {
  const path = '/api/admin/users/09eeae80-2f5c-418c-84e9-901f764aec37';
  const token = 'session';
  const time = String(Date.now());
  const phoneWithId = { ...phone, device_id: deviceId };
  const update = t.mock.method(AdminDevice, 'update', async () => [1]);
  function deletionRequest(context) {
    const input = [context, time, 'DELETE', path, sha(token), sha('')].join('\n');
    return {
      originalUrl: path, method: 'DELETE', is: () => false,
      headers: { 'x-admin-time': time, 'x-admin-signature': sign('sha256', Buffer.from(input), action.privateKey).toString('base64') },
    };
  }

  const ordinaryProof = deletionRequest('alister-admin-v1');
  const deletionProof = deletionRequest('alister-admin-delete-user-v1');
  assert.equal(await verifyPhoneRequest(ordinaryProof, phoneWithId, token), false);
  assert.equal(await verifyPhoneRequest(deletionProof, { ...phoneWithId, device_id: 'and-' + deviceId.slice(4) }, token), false);
  assert.equal(await verifyPhoneRequest({ ...deletionProof, originalUrl: path + '/' }, phoneWithId, token), false);
  assert.equal(await verifyPhoneRequest(deletionProof, phoneWithId, 'different-admin-session'), false);
  assert.equal(update.mock.callCount(), 0);
  assert.equal(await verifyPhoneRequest(deletionProof, phoneWithId, token), true);
  assert.equal(update.mock.callCount(), 1);
});
