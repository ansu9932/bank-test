const { withOpenDepositAccount } = require('../services/depositAccountLock');
const { Account, Transaction } = require('../models');
const cashfree = require('../utils/cashfree');
const { creditDeposit } = require('./paymentController');
const { createAuditLog } = require('../middleware/auditLogger');
const { normalizeTransferMethods } = require('../utils/transferMethods');
const { convertUsdToInr } = require('../utils/currency');
const { displayName } = require('../utils/helpers');
const { success, error, badRequest, notFound } = require('../utils/apiResponse');
const logger = require('../utils/logger');

const UPI_MAX_INR = 100000;
const MAX_DEPOSIT_USD = 50000000;
const METHODS = { upi: 'upi', card: 'cc,dc', netbanking: 'nb' };
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

exports.provider = (req, res) => success(res, {
  provider: cashfree.enabled() ? 'cashfree' : 'razorpay',
});

exports.create = async (req, res) => {
  if (!cashfree.enabled() || !cashfree.isConfigured()) {
    return error(res, 'Cashfree checkout is currently unavailable.', 503);
  }

  const { attemptId, paymentMethod } = req.body;
  const usdCents = cashfree.minorUnits(req.body.amount);
  if (!usdCents || usdCents < 100 || usdCents > MAX_DEPOSIT_USD * 100) {
    return badRequest(res, 'Enter a valid USD deposit amount with up to two decimal places.');
  }
  if (typeof attemptId !== 'string' || !UUID.test(attemptId)
      || typeof paymentMethod !== 'string' || !Object.hasOwn(METHODS, paymentMethod)) {
    return badRequest(res, 'Select a payment method and start a new checkout.');
  }

  const amount = usdCents / 100;
  const orderRef = `DEP-CF-${attemptId.toLowerCase().replace(/-/g, '').slice(0, 22)}`;
  try {
    const account = await Account.findOne({ where: { user_id: req.user.id } });
    if (!account) return notFound(res, 'No active bank account found for this profile.');
    if (!normalizeTransferMethods(account.transfer_methods).add_money) {
      return error(res, 'Add Money is currently disabled on your account.', 403);
    }

    const phone = String(req.user.phone || '').replace(/[\s()-]/g, '');
    if (!/^\+?\d{8,15}$/.test(phone)) {
      return badRequest(res, 'Add a valid phone number to your profile before using Cashfree.');
    }

    const where = { reference_number: orderRef };
    let txn = await Transaction.findOne({ where });
    let created = false;
    if (!txn) {
      const { inrAmount, rate } = await convertUsdToInr(amount);
      if (!cashfree.minorUnits(inrAmount)) return error(res, 'Could not quote the INR deposit amount.', 502);
      if (paymentMethod === 'upi' && inrAmount > UPI_MAX_INR) {
        return badRequest(res, 'This deposit exceeds ₹100,000. Choose Card or Net Banking.');
      }
      // The ledger record and FX quote must exist before a payment session is returned.
      const pending = await withOpenDepositAccount(account.id, (transaction) => Transaction.findOrCreate({
        transaction,
        where,
        defaults: {
          account_id: account.id,
          transaction_type: 'credit',
          transfer_mode: 'IMPS',
          amount,
          category: 'deposit',
          status: 'pending',
          description: 'Cashfree deposit awaiting payment',
          narration: `Cashfree ${paymentMethod} · ${orderRef}`,
          from_account_name: 'Cashfree Deposit',
          tags: {
            provider: 'cashfree', attemptId, paymentMethod, currency: 'INR', inrAmount, fxRate: rate,
            expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          },
        },
      }));
      if (!pending) return error(res, 'This account can no longer accept deposits.', 409);
      [txn, created] = pending;
    }

    const tags = txn.tags || {};
    if (txn.account_id !== account.id || txn.category !== 'deposit' || tags.provider !== 'cashfree'
        || tags.attemptId !== attemptId || tags.paymentMethod !== paymentMethod
        || cashfree.minorUnits(txn.amount) !== usdCents) {
      return error(res, 'This checkout reference cannot be reused. Start a new deposit.', 409);
    }
    if (txn.status !== 'pending' || !(Date.parse(tags.expiresAt) > Date.now())) {
      return error(res, 'This checkout has already finished or expired. Check your transactions or start a new deposit.', 409);
    }

    const returnUrl = new URL('/dashboard/deposit', process.env.FRONTEND_URL || 'https://alisterbank.online');
    returnUrl.searchParams.set('cashfree_order', orderRef);
    const notifyUrl = new URL('/api/payments/cashfree/webhook', process.env.API_PUBLIC_URL || 'https://api.alisterbank.online');
    const order = await cashfree.createOrder({
      order_id: orderRef,
      order_amount: tags.inrAmount,
      order_currency: tags.currency,
      order_expiry_time: tags.expiresAt,
      customer_details: {
        customer_id: String(req.user.id),
        customer_phone: phone,
        customer_name: displayName(req.user, 'Customer').slice(0, 100),
        ...(req.user.email && { customer_email: req.user.email }),
      },
      order_meta: {
        return_url: returnUrl.href,
        notify_url: notifyUrl.href,
        payment_methods: METHODS[paymentMethod],
      },
    }, attemptId);

    if (order.order_id !== orderRef || order.order_currency !== tags.currency
        || cashfree.minorUnits(order.order_amount) !== cashfree.minorUnits(tags.inrAmount)) {
      throw new Error('Cashfree order does not match the stored quote');
    }
    if (order.order_status !== 'ACTIVE' || !order.payment_session_id) {
      return error(res, 'This Cashfree order is no longer available for payment. Check its status before retrying.', 409);
    }

    if (created) {
      createAuditLog({
        userId: req.user.id,
        action: 'DEPOSIT_ORDER_CREATED',
        entityType: 'Transaction',
        entityId: orderRef,
        ipAddress: req.ip,
        status: 'success',
        description: `Cashfree deposit order for USD ${amount}`,
      }).catch(() => {});
    }

    return success(res, {
      orderRef, amount, inrAmount: tags.inrAmount, mode: cashfree.mode(),
      paymentSessionId: order.payment_session_id,
    });
  } catch (err) {
    logger.error(`Cashfree checkout creation failed (${orderRef}): ${err.status || ''} ${err.code || err.name}`);
    if ([400, 422].includes(err.status)) {
      return badRequest(res, 'Cashfree could not accept this amount or payment method. Check your details or choose another method.');
    }
    return error(res, 'Cashfree checkout could not start. Please try again.', 502);
  }
};

exports.webhook = async (req, res) => {
  if (!cashfree.isConfigured()) return error(res, 'Cashfree webhook unavailable.', 503);
  if (!cashfree.verifyWebhook(req.rawBody, req.get('x-webhook-timestamp'), req.get('x-webhook-signature'))) {
    return error(res, 'Invalid Cashfree webhook signature.', 400);
  }
  const event = JSON.parse(req.rawBody.toString('utf8'));
  const { order, payment } = event.data || {};
  if (event.type !== 'PAYMENT_SUCCESS_WEBHOOK' || !cashfree.ORDER_REF.test(order?.order_id || '')) {
    return res.sendStatus(200);
  }

  try {
    const verified = cashfree.verifiedPayment(order, payment);
    if (!verified) throw new Error('Payment amount, currency, or identifier could not be verified');
    await creditDeposit({ ...verified, provider: 'cashfree' });
    return res.sendStatus(200);
  } catch (err) {
    logger.error(`Cashfree webhook processing failed (${order.order_id}): ${err.message}`);
    return error(res, 'Cashfree webhook could not be processed.', 500);
  }
};

exports.reconcile = async (req, res) => {
  const orderRef = req.params.orderRef;
  if (!cashfree.ORDER_REF.test(orderRef || '')) return notFound(res, 'Deposit order not found.');

  try {
    const account = await Account.findOne({ where: { user_id: req.user.id } });
    if (!account) return notFound(res, 'Deposit order not found.');
    const txn = await Transaction.findOne({
      where: { account_id: account.id, reference_number: orderRef, category: 'deposit' },
    });
    if (txn?.tags?.provider !== 'cashfree') return notFound(res, 'Deposit order not found.');
    if (txn.status === 'success') return success(res, { status: 'completed' });
    if (!cashfree.isConfigured()) return error(res, 'Cashfree status check unavailable.', 503);

    const order = await cashfree.getOrder(orderRef);
    if (order.order_id !== orderRef) throw new Error('Unexpected Cashfree order reference');
    if (order.order_status !== 'PAID') {
      const expired = ['EXPIRED', 'TERMINATED'].includes(order.order_status);
      return success(res, { status: expired ? 'expired' : 'pending' });
    }
    const payments = await cashfree.getPayments(orderRef);
    const verified = payments.map((payment) => cashfree.verifiedPayment(order, payment)).find(Boolean);
    if (!verified) throw new Error('Paid Cashfree order has no matching successful payment');
    await creditDeposit({ ...verified, provider: 'cashfree' });
    return success(res, { status: 'completed' });
  } catch (err) {
    logger.error(`Cashfree status check failed (${orderRef}): ${err.status || ''} ${err.code || err.name}`);
    return error(res, 'Cashfree payment status could not be confirmed. Try again shortly.', 502);
  }
};
