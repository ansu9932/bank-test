const { withOpenDepositAccount } = require('../services/depositAccountLock');
const crypto = require('crypto');
const { randomUUID } = require('crypto');
const axios = require('axios');
const sequelize = require('../config/database');
const { Account, Transaction, Notification, User } = require('../models');
const { createUpiQr, isConfigured } = require('../utils/razorpay');
const { cleanQrDataUriFromBuffer } = require('../utils/qrClean');
const { convertUsdToInr } = require('../utils/currency');
const { createAuditLog } = require('../middleware/auditLogger');
const { sendTransferAlertEmail } = require('../services/emailService');
const { success, error, badRequest, notFound } = require('../utils/apiResponse');
const { normalizeTransferMethods } = require('../utils/transferMethods');
const { displayName } = require('../utils/helpers');
const logger = require('../utils/logger');

// ─── Config ──────────────────────────────────────────────────────────────────
const MIN_DEPOSIT = 1;
const MAX_DEPOSIT = 100000;           // UPI/QR per-transaction ceiling ($1L)
const QR_TTL_SECONDS = 60 * 60; // single-use QR valid for 1 hour
const DEPOSIT_DESCRIPTION = 'Instant Funds Deposited via Secure UPI QR';
const PENDING_DESCRIPTION = 'UPI deposit via Secure QR (awaiting payment)';

// The DB enum has no literal "completed" — `success` is the app-wide canonical
// completed state. We persist `success` and translate to the public API string.
const DB_COMPLETED = 'success';
const API_COMPLETED = 'completed';
const API_PENDING = 'pending';

/** Compact, unique order reference embedded in Razorpay notes + reference_number. */
function buildOrderRef() {
  return `DEP-${randomUUID().replace(/-/g, '').slice(0, 22)}`;
}

/**
 * Cryptographically verify a Razorpay webhook using the standard `crypto` lib.
 * Razorpay signs the EXACT raw request body with HMAC-SHA256 keyed on the
 * webhook secret; the hex digest must equal the `x-razorpay-signature` header.
 *
 * @param {Buffer|string} rawBody  Unmodified request body bytes.
 * @param {string} signature       `x-razorpay-signature` header value.
 * @param {string} secret          process.env.RAZORPAY_WEBHOOK_SECRET.
 * @returns {boolean} true only on an authentic, timing-safe match.
 */
function verifyRazorpaySignature(rawBody, signature, secret) {
  if (!rawBody || !signature || !secret) return false;
  try {
    const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody), 'utf8');
    const expected = crypto.createHmac('sha256', secret).update(body).digest('hex');
    const expectedBuf = Buffer.from(expected, 'utf8');
    const receivedBuf = Buffer.from(String(signature), 'utf8');
    // Length check guards timingSafeEqual against throwing on mismatched sizes.
    if (expectedBuf.length !== receivedBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, receivedBuf);
  } catch (err) {
    logger.error(`Razorpay signature verification error: ${err.message}`);
    return false;
  }
}

// ─── Create UPI QR ─────────────────────────────────────────────────────────────
// POST /api/payments/create-qr   (protected)
exports.createQR = async (req, res) => {
  try {
    if (!isConfigured()) {
      return error(res, 'Payment gateway is not configured. Please try again later.', 503);
    }

    const amount = parseFloat(req.body.amount);
    if (!amount || Number.isNaN(amount) || amount <= 0) {
      return badRequest(res, 'Please enter a valid deposit amount.');
    }
    if (amount < MIN_DEPOSIT) return badRequest(res, `Minimum deposit is $${MIN_DEPOSIT}.`);
    if (amount > MAX_DEPOSIT) {
      return badRequest(res, `Maximum deposit per QR is $${MAX_DEPOSIT.toLocaleString('en-US')}.`);
    }

    const account = await Account.findOne({ where: { user_id: req.user.id } });
    if (!account) return notFound(res, 'No active bank account found for this profile.');

    // ── Add Money lock ────────────────────────────────────────────────────────
    // Deposits are an admin-activated feature, disabled by default per account.
    if (!normalizeTransferMethods(account.transfer_methods).add_money) {
      return error(res, 'Add Money is currently disabled on your account. Please contact Alister Bank to enable it.', 403);
    }

    // ── USD → INR conversion ────────────────────────────────────────────────
    // The wallet is denominated in USD, but UPI settles in INR. Convert the USD
    // top-up the user entered into its live-rate INR equivalent and mint the QR
    // for that rupee amount (e.g. $1 → ₹95). The wallet is still credited the
    // original USD value on payment (see creditDeposit).
    const { inrAmount, rate } = await convertUsdToInr(amount);
    if (!inrAmount || Number.isNaN(inrAmount) || inrAmount <= 0) {
      return error(res, 'Could not determine the current exchange rate. Please try again.');
    }

    // Business Elite accounts show the registered company name everywhere.
    const userName = displayName(req.user, 'Customer');
    const orderRef = buildOrderRef();

    // Inject the user's tracking details so UPI apps render the payee cleanly
    // as "Alister Bank - <User Name>" and the webhook can resolve the account.
    const description = `Alister Bank - ${userName}`.slice(0, 250);
    const notes = {
      orderRef,
      userId: String(req.user.id),
      accountId: String(account.id),
      userName,
      purpose: 'wallet_topup',
      // FX context so the credited USD value is recoverable from the webhook.
      usdAmount: String(amount),
      inrAmount: String(inrAmount),
      fxRate: String(rate),
    };

    const qr = await createUpiQr({
      amount: inrAmount, // QR is minted in INR (the converted rupee amount)
      description,
      notes,
      closeBy: Math.floor(Date.now() / 1000) + QR_TTL_SECONDS,
    });

    // Fetch the QR image from Razorpay. Razorpay returns a branded *poster*
    // (logo + merchant name + UPI logos around the code), so we decode the UPI
    // payload and regenerate a clean, QR-only image. If decoding isn't possible
    // we inline the original poster as base64; if even the fetch fails we fall
    // back to the raw Razorpay image_url rather than failing QR creation.
    let qrImage = qr.image_url;
    try {
      const imgResponse = await axios.get(qr.image_url, { responseType: 'arraybuffer', timeout: 8000 });
      const buffer = Buffer.from(imgResponse.data);

      const cleaned = await cleanQrDataUriFromBuffer(buffer);
      if (cleaned) {
        qrImage = cleaned; // clean, scannable, QR-only image
      } else {
        const base64 = buffer.toString('base64');
        const mimeType = imgResponse.headers['content-type'] || 'image/png';
        qrImage = `data:${mimeType};base64,${base64}`;
      }
    } catch (imgErr) {
      logger.error(`QR image fetch failed (${orderRef}); falling back to image_url: ${imgErr.message}`);
    }

    // Publish a checkout only after its ledger entry commits. A removed
    // account or one closed while the gateway was responding cannot issue it.
    const ready = await withOpenDepositAccount(account.id, (transaction) =>
      Transaction.create({
        account_id: account.id,
        reference_number: orderRef,
        transaction_type: 'credit',
        transfer_mode: 'IMPS',
        amount,
        description: PENDING_DESCRIPTION,
        narration: `Razorpay UPI · ${orderRef}`,
        category: 'deposit',
        status: 'pending',
        from_account_name: 'UPI Instant Deposit',
        tags: {
          provider: 'razorpay',
          qrId: qr.id,
          orderRef,
          userId: String(req.user.id),
          // FX metadata — `depositCurrency: USD` tells creditDeposit to credit
          // the original USD `amount` (above) rather than the INR paise paid.
          depositCurrency: 'USD',
          usdAmount: amount,
          inrAmount,
          fxRate: rate,
        },
      }, { transaction })
    );
    if (!ready) return error(res, 'This account can no longer accept deposits.', 409);

    logger.info(`UPI QR created: orderRef=${orderRef} qrId=${qr.id} amount=$${amount} (₹${inrAmount} @ ${rate}) user=${req.user.id}`);

    return success(res, {
      orderRef,
      qrId: qr.id,
      image_url: qrImage,
      amount,            // USD top-up credited to the wallet on payment
      inrAmount,         // INR amount actually charged on the UPI rail
      fxRate: rate,      // USD → INR rate applied
      currency: 'USD',
      description,
      status: qr.status,
      expiresAt: qr.close_by ? new Date(qr.close_by * 1000).toISOString() : null,
    }, 'Secure UPI QR generated. Scan to complete your deposit.');
  } catch (err) {
    logger.error(`create-qr error: ${err.message}`);
    if (err.message === 'RAZORPAY_NOT_CONFIGURED') {
      return error(res, 'Payment gateway is not configured. Please try again later.', 503);
    }
    return error(res, 'Could not generate the payment QR. Please try again.');
  }
};

/**
 * Atomically credit a verified UPI deposit (idempotent on orderRef).
 * Flips the pending transaction → success and increments the account balance.
 * @returns {Promise<boolean>} true when a fresh credit was applied.
 */
async function creditDeposit({ orderRef, paymentId, amountPaise, notes, provider = 'razorpay' }) {
  const paidAmount = Number(amountPaise) / 100;
  if (!Number.isSafeInteger(Number(amountPaise)) || paidAmount <= 0) {
    logger.warn(`creditDeposit skipped — invalid amount (orderRef=${orderRef}, payment=${paymentId}).`);
    return false;
  }

  const reference = orderRef || paymentId;
  if (!reference) return false;
  const where = { reference_number: reference };
  const existing = await Transaction.findOne({ where });
  const cashfree = provider === 'cashfree';
  if (cashfree && !existing) throw new Error('Cashfree order has no matching deposit');
  if (!existing && notes?.purpose !== 'wallet_topup') return false;

  const accountId = existing?.account_id || notes?.accountId;
  const accountWhere = accountId ? { id: accountId } : { user_id: notes?.userId };
  if (!accountId && !notes?.userId) return false;

  try {
    const description = cashfree ? 'Funds deposited via Cashfree' : DEPOSIT_DESCRIPTION;
    const counterparty = cashfree ? 'Cashfree Deposit' : 'UPI Instant Deposit';
    const credit = await sequelize.transaction(async (t) => {
      const options = { transaction: t, lock: t.LOCK.UPDATE };
      const locked = await Account.findOne({ where: accountWhere, ...options });
      if (!locked) throw new Error('Deposit account no longer exists');
      // Check the current status after acquiring the account lock. A webhook
      // and a return-page reconciliation can reach this code at the same time.
      const txn = await Transaction.findOne({ where, ...options });
      if (txn && (txn.account_id !== locked.id || txn.category !== 'deposit'
          || (txn.tags?.provider || 'razorpay') !== provider)) {
        throw new Error('Deposit order does not belong to this account and gateway');
      }
      if (cashfree && (!txn || txn.tags.currency !== 'INR'
          || Math.round(Number(txn.tags.inrAmount) * 100) !== Number(amountPaise))) {
        throw new Error('Cashfree payment does not match the stored INR quote');
      }
      if (txn?.status === DB_COMPLETED) return null;
      if (txn && txn.status !== 'pending') throw new Error('Deposit is no longer pending');

      const quotedUsd = Number(txn?.tags?.usdAmount || notes?.usdAmount);
      const creditAmount = cashfree ? Number(txn.amount) : (quotedUsd > 0 ? quotedUsd : paidAmount);
      if (!Number.isFinite(creditAmount) || creditAmount <= 0) throw new Error('Invalid deposit credit');
      const balanceBefore = Number(locked.balance);
      const addCredit = (balance) => (Math.round(Number(balance) * 100) + Math.round(creditAmount * 100)) / 100;
      const balanceAfter = addCredit(balanceBefore);
      await locked.update({
        balance: balanceAfter,
        available_balance: addCredit(locked.available_balance),
      }, { transaction: t });

      const changes = {
        status: DB_COMPLETED,
        amount: creditAmount,
        balance_before: balanceBefore,
        balance_after: balanceAfter,
        description,
        processed_at: new Date(),
        tags: { ...(txn?.tags || {}), provider, orderRef, paymentId, paidAmount },
      };
      if (txn) {
        await txn.update(changes, { transaction: t });
      } else {
        // Legacy Razorpay orders could have been sent before their row existed.
        await Transaction.create({
          ...changes,
          account_id: locked.id,
          reference_number: reference,
          transaction_type: 'credit',
          transfer_mode: 'IMPS',
          narration: `Razorpay deposit · ${reference}`,
          category: 'deposit',
          from_account_name: counterparty,
        }, { transaction: t });
      }
      await Notification.create({
        user_id: locked.user_id,
        title: `$${creditAmount.toLocaleString('en-US')} added to your account`,
        message: `${description}. Ref: ${paymentId || reference}`,
        type: 'transaction',
        priority: 'high',
      }, { transaction: t });
      return { creditAmount, balanceAfter, userId: locked.user_id };
    });
    if (!credit) return false;
    const { creditAmount, balanceAfter, userId } = credit;
    logger.info(`Deposit credited: provider=${provider} order=${reference} payment=${paymentId} amount=${creditAmount} USD`);

    createAuditLog({
      userId,
      action: 'DEPOSIT_CREDITED',
      entityType: 'Transaction',
      entityId: String(orderRef || paymentId).slice(0, 100),
      status: 'success',
      description: `Deposit of $${creditAmount} credited via ${provider}.`,
    }).catch(() => {});

    // Transaction alert email — every successful CREDIT notifies the user.
    User.findByPk(userId).then((u) => {
      if (!u?.email) return;
      return sendTransferAlertEmail(u.email, u.first_name || 'Customer', {
        type: 'credit',
        amount: creditAmount.toFixed(2),
        reference,
        counterparty,
        mode: cashfree ? 'Cashfree' : 'UPI',
        balance: balanceAfter.toFixed(2),
        time: new Date().toLocaleString('en-US'),
      });
    }).catch((e) => logger.error(`Deposit credit email failed: ${e.message}`));

    return true;
  } catch (err) {
    logger.error(`creditDeposit transaction failed (orderRef=${orderRef}, payment=${paymentId}): ${err.message}`);
    throw err;
  }
}

exports.creditDeposit = creditDeposit;

// ─── Webhook listener ────────────────────────────────────────────────────────
// POST /api/payments/webhook   (public, signature-verified)
exports.webhook = async (req, res) => {
  try {
    const signature = req.headers['x-razorpay-signature'];
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    const rawBody = req.rawBody || JSON.stringify(req.body || {});

    // 1) Strict cryptographic signature validation.
    if (!verifyRazorpaySignature(rawBody, signature, secret)) {
      logger.warn('Razorpay webhook REJECTED — invalid or missing signature.');
      return res.status(400).json({ success: false, message: 'Invalid webhook signature.' });
    }

    const event = req.body?.event;
    const payload = req.body?.payload || {};
    logger.info(`Razorpay webhook verified — event=${event}`);

    // 2) Act only on a confirmed successful capture / QR credit.
    if (event === 'payment.captured' || event === 'qr_code.credited') {
      const paymentEntity = payload.payment?.entity;
      if (!paymentEntity) {
        logger.warn(`Webhook ${event} had no payment entity — acknowledged.`);
        return res.status(200).json({ success: true, received: true });
      }

      const notes = paymentEntity.notes || payload.qr_code?.entity?.notes || {};
      const orderRef = notes.orderRef || null;

      logger.info(`Crediting deposit — orderRef=${orderRef} payment=${paymentEntity.id} amount(paise)=${paymentEntity.amount}`);

      await creditDeposit({
        orderRef,
        paymentId: paymentEntity.id,
        amountPaise: paymentEntity.amount,
        notes,
      });

      return res.status(200).json({ success: true, received: true });
    }

    // 3) Acknowledge unrelated events so Razorpay stops retrying.
    return res.status(200).json({ success: true, received: true, ignored: event });
  } catch (err) {
    logger.error(`Webhook processing error: ${err.message}`);
    // Non-2xx → Razorpay retries delivery (good for transient DB failures).
    return res.status(500).json({ success: false, message: 'Webhook processing failed.' });
  }
};

// ─── Poll deposit status ─────────────────────────────────────────────────────
// GET /api/payments/status/:orderRef   (protected)
exports.getStatus = async (req, res) => {
  try {
    const { orderRef } = req.params;
    if (!orderRef) return badRequest(res, 'Order reference is required.');

    const account = await Account.findOne({ where: { user_id: req.user.id } });
    if (!account) return notFound(res, 'Account not found.');

    const txn = await Transaction.findOne({
      where: { account_id: account.id, reference_number: orderRef, category: 'deposit' },
    });

    if (txn && txn.status === DB_COMPLETED) {
      return res.status(200).json({
        success: true,
        status: API_COMPLETED,
        amount: parseFloat(txn.amount),
        balance: parseFloat(account.balance),
        available_balance: parseFloat(account.available_balance),
        paymentId: (txn.tags && txn.tags.paymentId) || txn.reference_number,
      });
    }

    return res.status(200).json({ success: true, status: API_PENDING });
  } catch (err) {
    logger.error(`Deposit status error: ${err.message}`);
    return error(res, 'Failed to fetch deposit status.');
  }
};
