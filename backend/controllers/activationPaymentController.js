const { Op } = require('sequelize');
const { sequelize, Account, User, ActivationPayment, Transaction, Notification, AuditLog } = require('../models');
const { quoteActivationDeposit } = require('../utils/currency');
const { generateReferenceNumber } = require('../utils/helpers');
const { sendActivationPaymentRequest, sendActivationPaymentReceipt } = require('../services/emailService');
const { success, badRequest, notFound, error } = require('../utils/apiResponse');
const logger = require('../utils/logger');

const PAYMENT_CUSTOMER = { model: User, as: 'customer', attributes: ['id', 'first_name', 'last_name', 'email'] };
const MAIL_LEASE_MS = 5 * 60 * 1000;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function parsePaymentUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function readAmount(value) {
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(String(value))) return null;
  const amount = Number(value);
  return amount > 0 ? amount : null;
}

function amountAfterCredit(balance, credit) {
  return ((Math.round(Number(balance) * 100) + Math.round(Number(credit) * 100)) / 100).toFixed(2);
}

async function sendPaymentMail(payment, account, user) {
  const receipt = Boolean(payment.confirmed_at);
  const sentField = receipt ? 'receipt_sent_at' : 'request_sent_at';
  if (payment[sentField]) return 'sent';

  const claimedAt = new Date();
  const [claimed] = await ActivationPayment.update({ mail_claimed_at: claimedAt }, {
    where: {
      id: payment.id,
      [sentField]: null,
      [Op.or]: [{ mail_claimed_at: null }, { mail_claimed_at: { [Op.lt]: new Date(Date.now() - MAIL_LEASE_MS) } }],
    },
  });
  if (!claimed) return 'sending';

  let delivered = false;
  try {
    const result = receipt
      ? await sendActivationPaymentReceipt(user.email, user.first_name, payment, account.status === 'active')
      : await sendActivationPaymentRequest(user.email, user.first_name, payment);
    delivered = result.success;
  } finally {
    await ActivationPayment.update({
      mail_claimed_at: null,
      ...(delivered ? { [sentField]: new Date() } : {}),
    }, { where: { id: payment.id, mail_claimed_at: claimedAt } });
  }
  return delivered ? 'sent' : 'failed';
}

exports.list = async (req, res) => {
  try {
    const page = Math.max(1, Math.min(100000, Number.parseInt(req.query.page, 10) || 1));
    const { count, rows } = await ActivationPayment.findAndCountAll({
      include: [PAYMENT_CUSTOMER, { model: Account, as: 'account', attributes: ['status', 'activation_deposit_due_at'] }],
      attributes: { exclude: ['payment_url'] },
      order: [['created_at', 'DESC']], limit: 30, offset: (page - 1) * 30,
    });
    return success(res, { payments: rows, total: count, page });
  } catch (err) {
    logger.error(`Activation payment listing failed: ${err.message}`);
    return error(res, 'Could not load activation payments.');
  }
};

exports.customers = async (req, res) => {
  try {
    const term = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 120) : '';
    const users = await User.findAll({
      where: {
        setup_completed: true,
        kyc_status: 'approved',
        ...(term && { [Op.or]: ['email', 'first_name', 'last_name', 'customer_id'].map(
          (field) => ({ [field]: { [Op.like]: `%${term}%` } })
        ) }),
      },
      include: [{
        model: Account, as: 'account', attributes: ['status', 'activation_deposit_due_at'],
        where: { currency: 'USD', status: { [Op.in]: ['active', 'frozen'] }, activation_deposit_done: false },
      }],
      attributes: ['id', 'customer_id', 'first_name', 'last_name', 'email'],
      order: [['created_at', 'DESC']], limit: 50,
    });
    return success(res, { users });
  } catch (err) {
    logger.error(`Activation customer lookup failed: ${err.message}`);
    return error(res, 'Could not load eligible users.');
  }
};

exports.create = async (req, res) => {
  const { userId, paymentUrl, amountInr } = req.body;
  const url = parsePaymentUrl(paymentUrl);
  const inr = readAmount(amountInr);
  if (!UUID.test(String(userId))) return badRequest(res, 'Select a user.');
  if (!url) return badRequest(res, 'Enter a valid HTTPS payment gateway link.');
  if (inr === null) return badRequest(res, 'Enter a positive INR amount with up to two decimal places.');

  let quote;
  try {
    quote = await quoteActivationDeposit(inr);
  } catch (err) {
    logger.warn(`Activation payment quote unavailable: ${err.message}`);
    return error(res, 'The current USD exchange rate is unavailable. Try again shortly.', 503);
  }
  if (!(quote.amountUsd >= 0.01 && quote.amountUsd < 1e13)) {
    return badRequest(res, 'The converted USD amount is outside the supported range.');
  }

  try {
    const result = await sequelize.transaction(async (transaction) => {
      const account = await Account.findOne({ where: { user_id: userId }, transaction, lock: transaction.LOCK.UPDATE });
      const user = await User.findByPk(userId, { transaction });
      if (!user?.setup_completed || user.kyc_status !== 'approved' || !account
        || account.currency !== 'USD' || !['active', 'frozen'].includes(account.status)) {
        return { message: 'Select an approved USD account with setup completed.' };
      }
      if (account.activation_deposit_done) return { message: 'The activation deposit is already complete.' };
      if (await ActivationPayment.findOne({ where: { account_id: account.id }, transaction })) {
        return { message: 'A deposit request already exists for this account. Use its row to retry the email.' };
      }
      const payment = await ActivationPayment.create({
        account_id: account.id,
        user_id: user.id,
        requested_by: req.admin.id,
        payment_url: url,
        amount_inr: inr,
        amount_usd: quote.amountUsd,
        inr_per_usd: quote.rate,
        rate_at: quote.rateAt,
      }, { transaction });
      await AuditLog.create({
        user_id: user.id, admin_id: req.admin.id, action: 'ACTIVATION_PAYMENT_REQUESTED',
        entity_type: 'ActivationPayment', entity_id: payment.id, ip_address: req.ip, status: 'success',
      }, { transaction });
      return { payment, account, user };
    });

    if (!result.payment) return error(res, result.message, 409);
    const { payment, account, user } = result;
    const mail = await sendPaymentMail(payment, account, user);
    return success(res, { id: payment.id, mail }, 'Deposit request saved.', 201);
  } catch (err) {
    logger.error(`Activation payment creation failed: ${err.name}`);
    return error(res, 'Could not send the deposit request. Check the payment list before retrying.');
  }
};

exports.confirm = async (req, res) => {
  if (!UUID.test(req.params.id)) return notFound(res, 'Deposit request not found.');

  try {
    const result = await sequelize.transaction(async (transaction) => {
      const payment = await ActivationPayment.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!payment) return null;
      const account = await Account.findByPk(payment.account_id, { transaction, lock: transaction.LOCK.UPDATE });
      const user = await User.findByPk(payment.user_id, { transaction });
      if (!account || !user) return null;
      if (payment.confirmed_at) return { payment, account, user, alreadyConfirmed: true };
      if (!payment.request_sent_at) return { message: 'Send the payment request email before confirming the deposit.' };
      if (account.activation_deposit_done || !['active', 'frozen'].includes(account.status) || account.currency !== 'USD') {
        return { message: 'This account is no longer eligible for activation credit.' };
      }

      const now = new Date();
      const expired = account.activation_deposit_due_at && new Date(account.activation_deposit_due_at) <= now;
      const status = expired ? 'frozen' : account.status;
      const reference = generateReferenceNumber('DEP');
      const balance = amountAfterCredit(account.balance, payment.amount_usd);
      await Transaction.create({
        account_id: account.id, reference_number: reference,
        transaction_type: 'credit', transfer_mode: 'SYSTEM', category: 'deposit',
        amount: payment.amount_usd, balance_before: account.balance, balance_after: balance,
        description: 'Activation deposit', status: 'success', processed_at: now,
        tags: { activationPaymentId: payment.id, amountInr: payment.amount_inr, inrPerUsd: payment.inr_per_usd },
      }, { transaction });
      await account.update({
        balance, available_balance: amountAfterCredit(account.available_balance, payment.amount_usd),
        status, activation_deposit_done: true, activation_deposit_at: now,
      }, { transaction });
      if (expired && user.account_status === 'active') {
        await user.update({ account_status: 'frozen' }, { transaction });
      }
      await payment.update({
        confirmed_at: now, confirmed_by: req.admin.id, reference_number: reference,
      }, { transaction });
      await Notification.create({
        user_id: user.id, title: 'Activation deposit received', type: 'transaction', priority: 'high',
        message: `$${Number(payment.amount_usd).toFixed(2)} USD was credited. ${status === 'active'
          ? 'Your account is fully activated.' : 'Contact support to unlock your account.'}`,
      }, { transaction });
      await AuditLog.create({
        user_id: user.id, admin_id: req.admin.id, action: 'ACTIVATION_PAYMENT_CONFIRMED',
        entity_type: 'ActivationPayment', entity_id: payment.id, ip_address: req.ip, status: 'success',
        new_values: { reference, amountUsd: payment.amount_usd },
      }, { transaction });
      return { payment, account, user };
    });
    if (!result) return notFound(res, 'Deposit request not found.');
    if (!result.payment) return error(res, result.message, 409);

    const { payment, account, user, alreadyConfirmed } = result;
    const mail = await sendPaymentMail(payment, account, user);
    return success(res, { mail, reference: payment.reference_number, accountStatus: account.status },
      alreadyConfirmed ? 'Deposit already credited.' : 'Deposit credited in USD.');
  } catch (err) {
    logger.error(`Activation payment confirmation failed: ${err.name}`);
    return error(res, 'Could not finish confirmation. Check the payment status before retrying.');
  }
};

exports.retryEmail = async (req, res) => {
  if (!UUID.test(req.params.id)) return notFound(res, 'Deposit request not found.');
  try {
    const payment = await ActivationPayment.findByPk(req.params.id, { include: [PAYMENT_CUSTOMER] });
    if (!payment?.customer) return notFound(res, 'Deposit request not found.');
    const account = await Account.findByPk(payment.account_id);
    if (!account) return notFound(res, 'Account not found.');
    const mail = await sendPaymentMail(payment, account, payment.customer);
    return success(res, { mail });
  } catch (err) {
    logger.error(`Activation payment email retry failed: ${err.name}`);
    return error(res, 'Could not send the deposit email.');
  }
};
