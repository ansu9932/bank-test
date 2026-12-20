'use strict';

const { Op, fn, col, where } = require('sequelize');
const { User, Account, Transaction, TransferRequest, Beneficiary, SupportTicket, CardRequest } = require('../models');
const { pairing } = require('./whatsappPilot');

// National numbers entered during onboarding need their own country's dialing prefix.
// Require the whole number and refuse ambiguous registrations, even if one is inactive.
const countries = [
  ['india', '91', 10], ['nepal', '977', 10], ['bhutan', '975', 8], ['bangladesh', '880', 10],
];
function nationalNumber(phone) {
  return countries.find(([, prefix, size]) => phone.startsWith(prefix) && phone.length === prefix.length + size);
}
function matches(user, phone) {
  const stored = user.phone.replace(/[\s-]/g, '');
  if (stored.startsWith('+')) return stored === '+' + phone;
  const country = countries.find(([name]) => name === user.country?.trim().toLowerCase());
  if (!country) return false;
  const [, prefix, size] = country;
  const digits = stored.replace(/^0/, '');
  return digits.length === size ? prefix + digits === phone : stored === phone && nationalNumber(phone) === country;
}

async function lookup(phone, now, number) {
  if (!/^[1-9]\d{6,14}$/.test(phone)) return null;
  const nation = nationalNumber(phone);
  const variants = [phone, '+' + phone];
  if (nation) {
    const local = phone.slice(nation[1].length);
    variants.push(local, '0' + local);
  }
  const normalized = [' ', '-', '\t', '\n', '\r'].reduce((f, ch) => fn('REPLACE', f, ch, ''), col('phone'));
  const attributes = ['id', 'customer_id', 'phone', 'country', 'email', 'first_name', 'account_status', 'kyc_status', 'email_verified',
    'setup_completed', 'archived_at', 'locked_until', 'mpin_locked_until', 'two_factor_enabled'];
  const candidates = await User.findAll({
    attributes,
    where: where(normalized, { [Op.in]: variants }), limit: 10, raw: true, logging: false,
  });
  if (candidates.length === 10) return null;
  const matching = candidates.filter(u => matches(u, phone));
  const test = number && pairing(phone, number, now);
  let user;
  if (test) {
    if (matching.some(candidate => candidate.id !== test.id)) return null;
    user = await User.findByPk(test.id, { attributes, raw: true, logging: false });
    if (!test.matches(user)) return null;
  } else {
    if (matching.length !== 1) return null;
    user = matching[0];
  }
  if (user.account_status !== 'active' || user.kyc_status !== 'approved' || user.archived_at ||
      !user.email_verified || !user.setup_completed || user.locked_until > now || user.mpin_locked_until > now ||
      !/^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(user.email)) return null;
  const accounts = await Account.findAll({
    attributes: ['id', 'account_type', 'status', 'currency', 'balance', 'available_balance', 'interest_rate',
      'daily_transfer_limit', 'card_issued', 'cheque_book_issued', 'activation_deposit_done', 'activation_deposit_due_at'],
    where: { user_id: user.id }, limit: 2, raw: true, logging: false,
  });
  const account = accounts[0];
  if (accounts.length !== 1 || account.status !== 'active' || account.currency !== 'USD' ||
      (!account.activation_deposit_done && account.activation_deposit_due_at && account.activation_deposit_due_at <= now)) return null;
  return { user, account };
}

// The relay receives only the fields necessary for one menu reply. Never pass through
// model objects, descriptions, destinations, ticket text, references or card identifiers.
async function details({ user, account }, option, now) {
  const user_id = user.id, account_id = account.id;
  switch (option) {
    case 16:
      if (!require('../loans/vault').permitted(user)) return { unavailable: true };
      return require('../loans/service').loanSummary(user.id, now);
    case 0: return { name: user.first_name.replace(/[^\p{L}\p{M} '-]/gu, '').trim().slice(0, 40) };
    case 1: return { balance: account.balance, available: account.available_balance };
    case 2: {
      const rows = await Transaction.findAll({
        attributes: ['transaction_type', 'amount', 'status', 'createdAt'],
        where: { account_id }, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: 5, raw: true,
      });
      return { recent: rows.map(r => ({ type: r.transaction_type, amount: r.amount, status: r.status, date: r.createdAt })) };
    }
    case 3:
    case 14: {
      const rows = await Transaction.findAll({
        attributes: ['transaction_type', [fn('SUM', col('amount')), 'total'], [fn('COUNT', col('id')), 'n']],
        where: { account_id, status: 'success', createdAt: { [Op.between]: [new Date(now - 30 * 86400000), new Date(now)] } },
        group: ['transaction_type'], raw: true,
      });
      const incoming = rows.find(r => r.transaction_type === 'credit');
      const outgoing = rows.find(r => r.transaction_type === 'debit');
      return { credits: incoming?.total ?? 0, debits: outgoing?.total ?? 0,
        received: Number(incoming?.n ?? 0), spent: Number(outgoing?.n ?? 0) };
    }
    case 4:
    case 13: {
      const card = option === 4;
      const request = await CardRequest.findOne({
        attributes: card ? ['status', 'controls'] : ['status'],
        where: { user_id, request_type: card ? 'debit_card' : 'cheque_book' },
        order: [['createdAt', 'DESC']], raw: true,
      });
      return { status: card && request?.controls?.frozen ? 'frozen' : request?.status ||
        ((card ? account.card_issued : account.cheque_book_issued) ? 'issued' : 'none') };
    }
    case 5: return { limit: account.daily_transfer_limit, pending: await TransferRequest.count({
      where: { from_account_id: account_id, status: { [Op.in]: ['pending', 'processing'] } },
    }) };
    case 6: return { kyc: 'approved' };
    case 7: return { rate: account.interest_rate };
    case 9: return { open: await SupportTicket.count({ where: { user_id, status: { [Op.in]: ['open', 'in_progress'] } } }) };
    case 10: return { twoFactor: !!user.two_factor_enabled };
    case 11: return { payees: await Beneficiary.count({ where: { user_id, is_active: true } }) };
    case 12: return { type: account.account_type };
    // Loan and investment estimates use customer-supplied hypothetical figures in the relay.
    case 8:
    case 15: return {};
    default: throw Error('Unsupported menu choice');
  }
}
module.exports = { lookup, details, matches };
