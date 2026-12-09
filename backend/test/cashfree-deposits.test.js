const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');

process.env.CASHFREE_PG_CLIENT_ID = 'test-id';
process.env.CASHFREE_PG_CLIENT_SECRET = 'test-secret';
process.env.CASHFREE_PG_MODE = 'sandbox';
process.env.NODE_ENV = 'test';

const cashfree = require('../utils/cashfree');
const db = require('../config/database');
const models = require('../models');
const audit = require('../middleware/auditLogger');
const email = require('../services/emailService');
test.mock.method(audit, 'createAuditLog', async () => {});
test.mock.method(email, 'sendTransferAlertEmail', async () => {});
const { creditDeposit } = require('../controllers/paymentController');
const controller = require('../controllers/cashfreeDepositController');

const orderRef = 'DEP-CF-0000000000000000000000';
const order = { order_id: orderRef, order_amount: 90.01, order_currency: 'INR' };
const payment = {
  cf_payment_id: '10000000000000001',
  order_id: orderRef,
  payment_status: 'SUCCESS',
  payment_amount: 90.01,
  payment_currency: 'INR',
};

test('verifies the signed raw bytes, including original decimal formatting', () => {
  const timestamp = '1785401067911';
  const raw = Buffer.from('{"amount":90.010}');
  const signature = createHmac('sha256', process.env.CASHFREE_PG_CLIENT_SECRET)
    .update(timestamp).update(raw).digest('base64');
  assert.equal(cashfree.verifyWebhook(raw, timestamp, signature), true);
  assert.equal(cashfree.verifyWebhook(Buffer.from(JSON.stringify(JSON.parse(raw))), timestamp, signature), false);
  assert.equal(cashfree.verifyWebhook(raw, '1785401067912', signature), false);
  assert.equal(cashfree.verifyWebhook(raw, timestamp, 'invalid'), false);
});

test('rejects mismatched order, failed payment, amount, and currency', () => {
  assert.equal(cashfree.verifiedPayment(order, payment).amountPaise, 9001);
  for (const changes of [
    { order_id: 'different' },
    { payment_status: 'FAILED' },
    { payment_amount: 90 },
    { payment_currency: 'USD' },
    { cf_payment_id: 10000000000000001 },
  ]) assert.equal(cashfree.verifiedPayment(order, { ...payment, ...changes }), null);
});

test('production will not use the sandbox gateway', () => {
  process.env.NODE_ENV = 'production';
  try {
    assert.equal(cashfree.isConfigured(), false);
  } finally {
    process.env.NODE_ENV = 'test';
  }
});

test('never credits a mismatched quote and serializes duplicate deposit fulfillment', async (t) => {
  const txn = {
    account_id: 'account',
    category: 'deposit',
    status: 'pending',
    amount: '1.00',
    tags: { provider: 'cashfree', currency: 'INR', inrAmount: 90.01 },
    async update(changes) { Object.assign(this, changes); },
  };
  const account = {
    id: 'account', user_id: 'customer', balance: '0.10', available_balance: '0.10',
    async update(changes) { Object.assign(this, changes); },
  };
  let available = Promise.resolve();
  t.mock.method(db, 'transaction', async (callback) => {
    const previous = available;
    let unlock;
    available = new Promise((resolve) => { unlock = resolve; });
    await previous;
    try { return await callback({ LOCK: { UPDATE: 'update' } }); }
    finally { unlock(); }
  });
  t.mock.method(models.Account, 'findOne', async () => account);
  t.mock.method(models.Transaction, 'findOne', async () => txn);
  const notification = t.mock.method(models.Notification, 'create', async () => ({}));
  t.mock.method(models.User, 'findByPk', async () => null);

  const info = { ...cashfree.verifiedPayment(order, payment), provider: 'cashfree' };
  await assert.rejects(creditDeposit({ ...info, amountPaise: 9000 }), /stored INR quote/);
  assert.equal(account.balance, '0.10');
  assert.deepEqual(await Promise.all([creditDeposit(info), creditDeposit(info)]), [true, false]);
  assert.equal(account.balance, 1.10);
  assert.equal(txn.status, 'success');
  assert.equal(notification.mock.callCount(), 1);
});

test('unknown signed payment events do not credit the ledger', async () => {
  const rawBody = Buffer.from('{"type":"PAYMENT_SUCCESS_WEBHOOK","data":{"order":{"order_id":"someone-elses-order"}}}');
  const timestamp = '1785401067911';
  const signature = createHmac('sha256', process.env.CASHFREE_PG_CLIENT_SECRET)
    .update(timestamp).update(rawBody).digest('base64');
  let status;
  await controller.webhook({
    rawBody,
    get: (name) => name === 'x-webhook-signature' ? signature : timestamp,
  }, { sendStatus: (value) => { status = value; } });
  assert.equal(status, 200);
});
