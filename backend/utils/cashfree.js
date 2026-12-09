const { createHmac, timingSafeEqual } = require('node:crypto');

const API_VERSION = '2025-01-01';
const BASE_URLS = {
  production: 'https://api.cashfree.com/pg',
  sandbox: 'https://sandbox.cashfree.com/pg',
};
const ORDER_REF = /^DEP-CF-[a-f0-9]{22}$/;

function mode() {
  return process.env.CASHFREE_PG_MODE || 'production';
}

function enabled() {
  return process.env.DEPOSIT_PAYMENT_PROVIDER === 'cashfree';
}

function isConfigured() {
  return Object.hasOwn(BASE_URLS, mode())
    && (process.env.NODE_ENV !== 'production' || mode() === 'production')
    && Boolean(process.env.CASHFREE_PG_CLIENT_ID && process.env.CASHFREE_PG_CLIENT_SECRET);
}

function minorUnits(amount) {
  if (typeof amount !== 'string' && typeof amount !== 'number') return null;
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(String(amount))) return null;
  return Math.round(Number(amount) * 100);
}

async function request(path, { body, idempotencyKey } = {}) {
  if (!isConfigured()) throw new Error('Cashfree Payment Gateway is not configured');
  const response = await fetch(BASE_URLS[mode()] + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      Accept: 'application/json',
      'x-api-version': API_VERSION,
      'x-client-id': process.env.CASHFREE_PG_CLIENT_ID,
      'x-client-secret': process.env.CASHFREE_PG_CLIENT_SECRET,
      ...(body && { 'Content-Type': 'application/json', 'x-idempotency-key': idempotencyKey }),
    },
    ...(body && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const err = new Error('Cashfree API request failed');
    err.status = response.status;
    err.code = typeof data?.code === 'string' && /^[a-z0-9_]{1,60}$/i.test(data.code)
      ? data.code : undefined;
    throw err;
  }
  return data;
}

const getOrder = (orderRef) => request(`/orders/${encodeURIComponent(orderRef)}`);
const getPayments = (orderRef) => request(`/orders/${encodeURIComponent(orderRef)}/payments`);

async function createOrder(body, idempotencyKey) {
  try {
    return await request('/orders', { body, idempotencyKey });
  } catch (err) {
    if (err.status === 409 && err.code === 'order_already_exists') return getOrder(body.order_id);
    throw err;
  }
}

function verifyWebhook(rawBody, timestamp, signature) {
  const secret = process.env.CASHFREE_PG_CLIENT_SECRET;
  if (!secret || !Buffer.isBuffer(rawBody) || !/^\d{10,16}$/.test(timestamp || '')) return false;
  if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return false;
  const digest = createHmac('sha256', secret).update(timestamp).update(rawBody).digest();
  return timingSafeEqual(digest, Buffer.from(signature, 'base64'));
}

function verifiedPayment(order, payment) {
  if (!ORDER_REF.test(order?.order_id || '') || payment?.payment_status !== 'SUCCESS') return null;
  if (payment.order_id && payment.order_id !== order.order_id) return null;
  const id = payment.cf_payment_id;
  const paymentId = typeof id === 'string' || Number.isSafeInteger(id) ? String(id) : '';
  const amount = minorUnits(payment.payment_amount);
  if (!/^\d{1,40}$/.test(paymentId) || !amount || amount !== minorUnits(order.order_amount)) return null;
  if (order.order_currency !== 'INR' || payment.payment_currency !== order.order_currency) return null;
  return { orderRef: order.order_id, paymentId, amountPaise: amount };
}

module.exports = {
  ORDER_REF, mode, enabled, isConfigured, minorUnits, createOrder, getOrder, getPayments, verifyWebhook, verifiedPayment,
};
