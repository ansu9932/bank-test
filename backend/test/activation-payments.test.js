const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Op } = require('sequelize');

process.env.NODE_ENV = 'test';
const { sequelize, User, Account, ActivationPayment, Transaction, Notification, AuditLog } = require('../models');
const email = require('../services/emailService');
const { parsePaymentUrl } = require('../utils/activationPayment');
const customer = require('../controllers/accountController');
const sendReceipt = test.mock.method(email, 'sendActivationPaymentReceipt', async () => ({ success: true }));
const admin = require('../controllers/activationPaymentController');

const gateway = 'https://checkout.example.test/pay?invoice=123&amount=9000.90';
const user = { id: randomUUID(), account_status: 'active', kyc_status: 'approved', setup_completed: true };

function fixture() {
  const account = {
    id: randomUUID(), user_id: user.id, currency: 'USD', status: 'active',
    activation_deposit_due_at: new Date(Date.now() + 3600000), activation_deposit_done: false,
    balance: '10.35', available_balance: '8.35', last_limit_reset: new Date(),
    toJSON() { return { id: this.id }; },
    async update(changes) { Object.assign(this, changes); },
  };
  const payment = {
    id: randomUUID(), account_id: account.id, user_id: user.id, requested_by: randomUUID(),
    request_sent_at: new Date(), amount_inr: '9000.90', amount_usd: '100.01', payment_url: gateway,
    reported_paid_at: null, confirmed_at: null,
    async update(changes) { Object.assign(this, changes); },
  };
  return { account, payment };
}

async function call(handler, req = {}) {
  const response = {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; },
  };
  await handler({ user, ...req }, response);
  return response;
}

test('only allows HTTPS checkout links without embedded credentials', () => {
  assert.equal(parsePaymentUrl(gateway), gateway);
  for (const url of [null, 'http://example.test', 'javascript:alert(1)', 'https://user:pass@example.test', '/pay']) {
    assert.equal(parsePaymentUrl(url), null);
  }
});

test('dashboard shows only the signed-in customer’s sent, pending request and locked quote', async t => {
  const { account, payment } = fixture();
  t.mock.method(Account, 'findOne', async ({ where }) => {
    assert.equal(where.user_id, user.id);
    return account;
  });
  t.mock.method(ActivationPayment, 'findOne', async ({ where }) => {
    assert.deepEqual(where, {
      user_id: user.id, account_id: account.id, request_sent_at: { [Op.ne]: null }, confirmed_at: null,
    });
    return payment;
  });
  const read = async () => (await call(customer.getAccountDetails)).body.data.account.activation_payment;
  assert.deepEqual(await read(), {
    amount_inr: payment.amount_inr, amount_usd: payment.amount_usd, payment_url: gateway, reported_paid_at: null,
  });
  payment.payment_url = 'http://example.test';
  assert.equal((await read()).payment_url, null);
  payment.payment_url = gateway;
  payment.reported_paid_at = new Date();
  assert.equal((await read()).payment_url, null);
  assert.equal((await read()).reported_paid_at, payment.reported_paid_at);
});

test('ineligible accounts cannot access or report a checkout', async t => {
  const { account } = fixture();
  const lookup = t.mock.method(ActivationPayment, 'findOne', async () => null);
  const update = t.mock.method(ActivationPayment, 'update', async () => [1]);
  let current;
  t.mock.method(Account, 'findOne', async () => current);
  for (const overrides of [
    { status: 'frozen' }, { activation_deposit_done: true }, { currency: 'INR' },
    { activation_deposit_due_at: new Date(Date.now() - 1000) },
  ]) {
    current = { ...account, ...overrides };
    assert.equal((await call(customer.getAccountDetails)).body.data.account.activation_payment, undefined);
    assert.equal((await call(customer.reportActivationPayment)).code, 400);
  }
  assert.equal(lookup.mock.callCount(), 0);
  assert.equal(update.mock.callCount(), 0);
});

test('reporting twice only timestamps the customer’s own pending payment and never credits it', async t => {
  const { account, payment } = fixture();
  t.mock.method(Account, 'findOne', async () => account);
  t.mock.method(ActivationPayment, 'update', async (changes, { where }) => {
    assert.deepEqual(Object.keys(changes), ['reported_paid_at']);
    assert.deepEqual(where, {
      user_id: user.id, account_id: account.id, request_sent_at: { [Op.ne]: null },
      confirmed_at: null, reported_paid_at: null,
    });
    if (payment.reported_paid_at) return [0];
    Object.assign(payment, changes);
    return [1];
  });
  t.mock.method(ActivationPayment, 'findOne', async ({ where }) => {
    assert.equal(where.account_id, account.id);
    assert.equal(where.user_id, user.id);
    assert.equal(where.confirmed_at, null);
    return payment;
  });
  const credit = t.mock.method(Transaction, 'create', async () => {});
  for (let i = 0; i < 2; i++) {
    assert.equal((await call(customer.reportActivationPayment, { body: { amount_usd: '9999' } })).code, 200);
  }
  assert.ok(payment.reported_paid_at);
  assert.equal(credit.mock.callCount(), 0);
  assert.equal(account.balance, '10.35');
});

test('approval locks the request and account, uses the stored USD amount and credits once on retry', async t => {
  const { account, payment } = fixture();
  const transaction = { LOCK: { UPDATE: 'UPDATE' } };
  t.mock.method(sequelize, 'transaction', async fn => fn(transaction));
  t.mock.method(ActivationPayment, 'findByPk', async (id, opts) => {
    assert.equal(id, payment.id);
    assert.deepEqual(opts, { transaction, lock: 'UPDATE' });
    return payment;
  });
  t.mock.method(Account, 'findByPk', async (id, opts) => {
    assert.equal(id, account.id);
    assert.deepEqual(opts, { transaction, lock: 'UPDATE' });
    return account;
  });
  t.mock.method(User, 'findByPk', async () => user);
  t.mock.method(ActivationPayment, 'update', async changes => { Object.assign(payment, changes); return [1]; });
  const credit = t.mock.method(Transaction, 'create', async () => {});
  const notify = t.mock.method(Notification, 'create', async () => {});
  const audit = t.mock.method(AuditLog, 'create', async () => {});
  const req = { params: { id: payment.id }, admin: { id: randomUUID() }, body: { amount_usd: '9999' } };
  const first = await call(admin.confirm, req);
  const second = await call(admin.confirm, req);
  assert.equal(first.code, 200);
  assert.equal(second.body.data.reference, first.body.data.reference);
  assert.equal(credit.mock.callCount(), 1);
  assert.equal(credit.mock.calls[0].arguments[0].amount, '100.01');
  assert.equal(credit.mock.calls[0].arguments[1].transaction, transaction);
  assert.equal(account.balance, '110.36');
  assert.equal(account.available_balance, '108.36');
  assert.equal(account.activation_deposit_done, true);
  assert.equal(payment.confirmed_by, req.admin.id);
  assert.equal(audit.mock.callCount(), 1);
  assert.equal(notify.mock.callCount(), 1);
  assert.equal(sendReceipt.mock.callCount(), 1);
});
