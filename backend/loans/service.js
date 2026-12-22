'use strict';
const crypto = require('node:crypto');
const { Op, Transaction } = require('sequelize');
const { sequelize, Account, User, Notification, AuditLog, AppSetting } = require('../models');
const { Loan, File, Ledger } = require('./models');
const { check, clean, application, clauses, version, products } = require('./policy');
const { DELAY, DAY, quote, state, settle, indiaDate } = require('./schedule');
const { seal, digest, decryptApplication, tag } = require('./vault');
const { sendLoanEmail } = require('../services/emailService');

const approvalLimitKey = 'loan_approval_limit_usd_cents';
const defaultApprovalLimit = 1_000_000_000_000;
const committedStatuses = ['approved', 'signing', 'scheduled', 'held', 'active'];

const ref = id => 'LN-' + id.slice(0, 8).toUpperCase();
const money = cents => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const data = row => ({ id: row.id, product: row.product, amount: row.amount, months: row.months,
  bps: row.bps, status: row.status, ...row.record });
const balanceOf = async (user_id, transaction) => Number(await Ledger.sum('delta', { where: { user_id }, transaction }) || 0);
async function approvalBudget(transaction) {
  const setting = await AppSetting.findOne({ where: { key: approvalLimitKey }, transaction, lock: Boolean(transaction) });
  check(setting || !transaction, 'The loan approval limit is unavailable.', 503);
  const limit = setting ? Number(setting.value) : defaultApprovalLimit;
  const committed = Number((await Loan.sum('amount', {
    where: { status: { [Op.in]: committedStatuses } }, transaction,
  })) ?? 0);
  check(Number.isSafeInteger(limit) && limit >= 0 && Number.isSafeInteger(committed) && committed >= 0,
    'The loan approval limit is unavailable.', 503);
  return { limit, committed, remaining: Math.max(0, limit - committed) };
}
const same = (x, y) => typeof x === 'string' && typeof y === 'string' && x.length === 64 && y.length === 64 &&
  /^[a-f0-9]+$/.test(x + y) && crypto.timingSafeEqual(Buffer.from(x), Buffer.from(y));
const policyHash = digest(JSON.stringify({ version, clauses, products }));
const identity = (user, account) => ({
  name: [user.first_name, user.last_name].join(' '), birth: user.date_of_birth, email: user.email,
  fatherName: user.father_name?.trim() || null, motherName: user.mother_name?.trim() || null,
  // Do not copy the full tax ID into any loan response or application snapshot.
  panMasked: /^[A-Z]{5}\d{4}[A-Z]$/.test(user.pan_number || '') ? '••••••' + user.pan_number.slice(-4) : null,
  phone: user.phone, address: [user.address_line1, user.address_line2, user.city, user.state, user.pincode, user.country].filter(Boolean).join(', '),
  state: user.state, country: user.country, occupation: user.occupation || '', business: user.company_name || '',
  ending: account.account_number.slice(-4),
});
const business = row => products.find(p => p.key === row.product).label;
const eligible = (user, account, now) => Boolean(user && !user.archived_at && user.account_status === 'active' &&
  user.setup_completed && user.email_verified && user.kyc_status === 'approved' && account &&
  account.user_id === user.id && account.status === 'active' && account.currency === 'USD' &&
  (account.activation_deposit_done || !account.activation_deposit_due_at || +account.activation_deposit_due_at > now));
function serialize(row, now, admin = false, detail = false) {
  const l = data(row);
  if (l.status === 'approved') l.offer = quote(l, now);
  const { rows, ...summary } = state(l, now);
  const { activity, offer, terms, decisionBy, sends, ...basic } = l;
  const response = { ...basic, label: business(row), reference: ref(l.id), summary,
    emi: offer?.emi, created: +row.createdAt, expires: row.challenge?.expires, retryAt: row.challenge?.sent + 60000 || null,
    mailPending: !!row.pending_mail?.length };
  if (admin || detail) {
    const form = decryptApplication(row);
    if (admin) Object.assign(response, { name: form.profile.name, customerId: row.user_id, customerRef: form.customerRef });
    if (detail) {
      Object.assign(response, { form, terms, activity, offer: offer ? { ...offer, rows } : null });
      if (l.status === 'approved') response.offerToken = tag('offer', l.id, l.terms.version, offer, l.offerUntil);
    }
  }
  return response;
}
function sendContent(row, type) {
  const title = business(row) + ' loan';
  const terms = money(row.amount) + ' USD at ' + (row.bps / 100).toFixed(2) + '% for ' + row.months + ' months.';
  switch (type) {
    case 'submitted': return ['Application received', title + ' · ' + terms + ' We will review your submitted documents.'];
    case 'approved': return ['Your loan preview was approved', 'Your ' + title.toLowerCase() + ' preview was approved. ' + terms + ' Your agreement will follow separately. This approval does not release funds.'];
    case 'agreement': return ['Review your loan preview agreement', terms + ' Sign in and open ' + ref(row.id) + ' to review the example payment schedule, fees and cancellation terms. No payment is due.'];
    case 'declined': return ['Loan review completed', 'Your application was declined. Sign in to read the specific reason. To request a review, contact Support with your reference.'];
    case 'scheduled': return ['Agreement confirmed', 'Your signed terms and schedule are available in Loans. Your loan preview normally updates after 12 minutes. No funds move to your bank account. Contact Support if it takes over 24 hours.'];
    case 'credit': return ['Loan preview updated', terms + ' Your schedule shows the first example installment on ' + row.record.offer.rows[0].date + ' (India time). No funds were disbursed and no payment is due.'];
    case 'return': return ['Installment skipped', 'The preview balance was too low. The example schedule shows a $5 return charge. No payment is required from your bank account.'];
    case 'closed': return ['Loan closed', 'Your outstanding loan balance is zero. Your repayment history is available in Loans.'];
    case 'held': return ['Loan preview on hold', 'The scheduling window passed. Contact Support to request a fresh loan preview.'];
    default: return ['Application cancelled', 'This request was cancelled before funding.'];
  }
}
function makeService({ clock = Date.now, mail = sendLoanEmail } = {}) {
  // Lock the user first for every write. Applications share a separate dollar
  // ledger. The savings account is read for eligibility only.
  async function locked(userId, loanId, task, accountNumber, options = {}) {
    return sequelize.transaction(options, async transaction => {
      const opts = { transaction, lock: true, logging: false };
      const user = await User.findByPk(userId, opts);
      check(user, 'A verified active account is required.', 403);
      let row;
      if (loanId) {
        row = await Loan.findOne({ ...opts, where: { id: loanId, user_id: user.id } });
        check(row, 'Loan unavailable.', 404);
      } else {
        check(typeof accountNumber === 'string' && /^\d{8,20}$/.test(accountNumber), 'Check your account number.', 403);
      }
      const where = { user_id: user.id, ...(row ? { id: row.account_id } : { account_number: accountNumber }) };
      const account = await Account.findOne({ ...opts, where });
      const now = clock();
      check(eligible(user, account, now), 'Check your account number and active USD account status.', 403);
      const profile = identity(user, account);
      const audit = (action, id, adminId, fields) => AuditLog.create({
        action: 'LOAN_' + action, user_id: user.id, admin_id: adminId || null, entity_type: 'Loan',
        entity_id: id, new_values: fields, status: 'success',
      }, { transaction });
      return task({ user, account, profile, row, transaction, now, audit });
    });
  }
  async function queue(row, types, transaction) {
    row.pending_mail = [...(row.pending_mail || []), ...types.map(type => ({ id: crypto.randomUUID(), type }))];
    for (const type of types) {
      const [title, message] = sendContent(row, type);
      await Notification.create({ user_id: row.user_id, title: 'Loans · ' + title, message, type: 'system',
        action_url: '/dashboard/loans' }, { transaction });
    }
  }
  // Claim one notice at a time so approval always precedes the agreement email.
  async function deliver(id) {
    for (let i = 0; i < 5; i++) {
      const claim = await sequelize.transaction(async transaction => {
        const row = await Loan.findByPk(id, { transaction, lock: true });
        const [first, ...rest] = row?.pending_mail || [];
        if (!first || first.after > clock()) return;
        const to = decryptApplication(row).profile.email;
        const user = await User.findByPk(row.user_id, { attributes: ['email','email_verified'], transaction });
        if (!user?.email_verified || user.email !== to) return;
        await row.update({ pending_mail: [{ ...first, after: clock() + 5 * 60000 }, ...rest] }, { transaction });
        return { id: first.id, to, content: sendContent(row, first.type) };
      });
      if (!claim) return;
      const result = await mail(claim.to, ref(id), ...claim.content);
      if (!result?.success) return;
      await sequelize.transaction(async transaction => {
        const row = await Loan.findByPk(id, { transaction, lock: true });
        if (row?.pending_mail?.[0]?.id === claim.id) {
          await row.update({ pending_mail: row.pending_mail.length === 1 ? null : row.pending_mail.slice(1) }, { transaction });
        }
      });
    }
  }
  async function fileSet(row, files, transaction) {
    const items = [];
    for (const { kind, label, content_type, bytes, checksum } of files) {
      await File.destroy({ where: { loan_id: row.id, kind }, transaction });
      await File.create({ loan_id: row.id, kind, content_type, checksum,
        encrypted: seal(bytes, row.id + '/' + kind) }, { transaction, logging: false });
      items.push({ kind, label, checksum });
    }
    return items;
  }
  async function issue(ctx) {
    const { user, row, now, transaction } = ctx;
    const prior = row.challenge;
    check(!prior || now >= prior.sent + 60000, 'Allow 60 seconds before requesting another code.', 429);
    const rows = await Loan.findAll({ where: { user_id: user.id }, attributes: ['record'], transaction });
    const times = rows.flatMap(r => r.record.sends || []).filter(at => at > now - DAY);
    check(times.length < 12 && times.filter(at => at > now - 3600000).length < 5, 'Email limit reached. Please try later.', 429);
    const code = String(crypto.randomInt(100000, 1000000));
    const nonce = crypto.randomUUID();
    row.record = { ...row.record, sends: [...(row.record.sends || []).filter(at => at > now - DAY), now] };
    row.challenge = { nonce, sent: now, expires: now + 300000, attempts: 0,
      hash: tag(row.id, row.status, row.record.acceptanceHash || row.record.applicationHash, user.email, nonce, code) };
    await row.save({ transaction });
    return { id: row.id, to: user.email, code, purpose: row.status === 'signing' ? 'agreement' : 'application',
      terms: money(row.amount) + ' USD over ' + row.months + ' months' };
  }
  async function sendCode(item) {
    let delivered = false;
    try {
      delivered = (await mail(item.to, ref(item.id), 'Confirm your loan ' + item.purpose,
        'Use this code only on your loan ' + item.purpose + ' for ' + item.terms + '. Ignore this if you did not request it.', item.code))?.success === true;
    } catch { /* The saved request can be resumed without submitting another application. */ }
    return { id: item.id, delivered };
  }
  function matchAccount(ctx, number) {
    check(typeof number === 'string' && /^\d{8,20}$/.test(number) && number === ctx.account.account_number,
      'Check your USD account number.', 403);
    return ctx.profile;
  }
  const profile = (user, number) => locked(user, null, ctx => matchAccount(ctx, number), number);
  async function apply(userId, input, files, authorize) {
    const app = application(input);
    const result = await locked(userId, null, async ctx => {
      const { user, account, now, transaction, audit } = ctx;
      const profile = matchAccount(ctx, input.accountNumber);
      check(input.policy === policyHash, 'Terms have changed. Reload the form.', 409);
      const existing = await Loan.findOne({ where: { user_id: userId, product: app.product.key,
        status: { [Op.in]: ['verifying','submitted','approved','signing','scheduled'] } }, transaction });
      check(!existing, 'An application for this product is in progress. Open it under My loans.', 409);
      const id = crypto.randomUUID();
      const filesMeta = files.map(({ kind, checksum, label }) => ({ kind, checksum, label }));
      check(app.documents.length === filesMeta.length && app.documents.every(([key]) => filesMeta.some(f => f.kind === key)),
        'Documents do not match the request.');
      const form = { profile, fields: app.fields, customerRef: user.customer_id };
      const record = { applicationAt: now, activity: [], files: filesMeta, terms: { version, clauses, policyHash },
        applicationHash: digest(JSON.stringify([id, form, app.product, app.amount, app.months, filesMeta, policyHash])) };
      ctx.row = await Loan.create({ id, user_id: userId, account_id: account.id, product: app.product.key,
        amount: app.amount, bps: app.product.bps, months: app.months, status: 'verifying', record,
        application: seal(JSON.stringify(form), id).toString('base64') }, { transaction, logging: false });
      if (authorize) await authorize(ctx);
      await fileSet(ctx.row, files, transaction);
      await audit('STARTED', id);
      return issue(ctx);
    }, input.accountNumber);
    return sendCode(result);
  }
  function contact(ctx) {
    const profile = decryptApplication(ctx.row).profile;
    check(profile.email === ctx.user.email && profile.phone === ctx.user.phone && profile.ending === ctx.profile.ending,
      'The registered contact has changed. Cancel this request and reapply.', 409);
  }
  async function review(id, by, input) {
    const owner = await Loan.findByPk(id, { attributes: ['user_id'] });
    check(owner, 'Application unavailable.', 404);
    const approve = input?.decision === 'approve';
    if (approve) {
      await AppSetting.findOrCreate({
        where: { key: approvalLimitKey }, defaults: { value: String(defaultApprovalLimit) },
      });
    }
    await locked(owner.user_id, id, async ctx => {
      const { row, transaction, audit, now } = ctx;
      check(row.status === 'submitted', 'This application has already been reviewed.', 409);
      check(['approve','decline'].includes(input?.decision), 'Choose a decision.');
      contact(ctx);
      if (approve) {
        check(input.reviewed === true, 'Confirm document and affordability review.');
        // A fresh read after obtaining the shared setting lock includes earlier approvals.
        const { remaining } = await approvalBudget(transaction);
        check(row.amount <= remaining, 'This application exceeds the remaining loan approval capacity.', 409);
      }
      const reason = approve ? null : clean(input.reason, 'a specific reason for declining');
      row.status = approve ? 'approved' : 'declined';
      row.record = { ...row.record, decisionBy: by, reviewedAt: now, reason, offerUntil: approve ? now + 14 * DAY : null };
      await queue(row, approve ? ['approved','agreement'] : ['declined'], transaction);
      await row.save({ transaction });
      await audit(row.status.toUpperCase(), id, by);
    }, undefined, approve ? { isolationLevel: Transaction.ISOLATION_LEVELS.READ_COMMITTED } : undefined);
    await deliver(id).catch(() => {});
    return { id };
  }
  async function sign(userId, id, input, signature) {
    const result = await locked(userId, id, async ctx => {
      const { row, transaction, now, audit } = ctx;
      contact(ctx);
      check(row.status === 'approved' && now < row.record.offerUntil, 'No current agreement to sign.', 409);
      const offer = quote(data(row), now);
      check(same(input.token, tag('offer', id, row.record.terms.version, offer, row.record.offerUntil)),
        'The schedule changed. Refresh and read it again.', 409);
      check(input.agree === true && typeof input.automatic === 'boolean' && input.kyc === true,
        'Confirm the terms and your verified KYC record.');
      const [file] = await fileSet(row, signature, transaction);
      row.status = 'signing';
      row.record = { ...row.record, offer, automatic: input.automatic, initialAutomatic: input.automatic,
        files: [...row.record.files, file], signatureAt: now,
        acceptanceHash: digest(JSON.stringify([row.record.applicationHash, input.token, file.checksum, input.automatic, now])) };
      await audit('SIGNATURE_ATTACHED', id);
      return issue(ctx);
    });
    return sendCode(result);
  }
  async function resend(userId, id, authorize) {
    return sendCode(await locked(userId, id, async ctx => {
      if (authorize) await authorize(ctx);
      contact(ctx);
      check(['verifying','signing'].includes(ctx.row.status), 'No pending confirmation.', 409);
      return issue(ctx);
    }));
  }
  async function confirm(userId, id, code, authorize) {
    const result = await locked(userId, id, async ctx => {
      if (authorize) await authorize(ctx);
      const { row, user, transaction, now, audit } = ctx;
      contact(ctx);
      const c = row.challenge;
      const signing = row.status === 'signing';
      check((signing || row.status === 'verifying') && c, 'This step has already been completed.', 409);
      check(c.expires > now && c.attempts < 5, 'Request a new code before continuing.', 409);
      check(typeof code === 'string' && /^\d{6}$/.test(code), 'Enter the six digits from the email.');
      if (!same(c.hash, tag(id, row.status, row.record.acceptanceHash || row.record.applicationHash, user.email, c.nonce, code))) {
        await row.update({ challenge: { ...c, attempts: c.attempts + 1 } }, { transaction });
        return { invalid: true }; // Persist failures, even though the HTTP response is an error.
      }
      if (signing) check(row.record.offerUntil > now && row.record.offer.anchor === indiaDate(now),
        'Refresh and review the updated agreement date before signing.', 409);
      row.challenge = null;
      row.status = signing ? 'scheduled' : 'submitted';
      row.record = { ...row.record, ...(signing ? { signedAt: now, creditAt: now + DELAY } : { submittedAt: now }) };
      await queue(row, [row.status], transaction);
      await row.save({ transaction });
      await audit(signing ? 'AGREEMENT_CONFIRMED' : 'APPLICATION_CONFIRMED', id);
      return { id };
    });
    check(!result.invalid, 'That code does not match. Check the latest loan email.', 400);
    await deliver(id).catch(() => {});
    return result;
  }

  async function returnPrincipal(id, adminId, expected) {
    check(adminId, 'An administrator is required.', 403);
    const owner = await Loan.findByPk(id, { attributes: ['user_id'] });
    check(owner, 'Loan unavailable.', 404);
    return change(owner.user_id, id, 'return-principal', expected, adminId);
  }

  async function change(userId, id, action, expected = {}, adminId = null) {
    const result = await locked(userId, id, async ctx => {
      const { row, transaction, now, audit } = ctx;
      if (action === 'cancel') {
        check(['verifying','submitted','approved','signing','scheduled','held'].includes(row.status), 'Credit has already posted.', 409);
        row.status = 'cancelled';
        row.challenge = null;
        row.record = { ...row.record, cancelledAt: now };
        row.pending_mail = null;
        await queue(row, ['cancelled'], transaction);
      } else if (action === 'cover') {
        check(row.status === 'active', 'No active loan.', 409);
        const due = state(data(row), now);
        const balance = await balanceOf(userId, transaction);
        const missing = due.totalDue - balance;
        check(missing > 0 && expected.n === due.nextN && expected.amount === missing,
          'The installment or preview balance changed. Refresh and try again.', 409);
        await Ledger.create({ user_id: userId, loan_id: id, reference: id + '/shortfall/' + crypto.randomUUID(),
          kind: 'test_funding', delta: missing, balance: balance + missing, posted_at: new Date(now) }, { transaction });
        row.record = { ...row.record, activity: [...row.record.activity,
          { kind: 'test_funding', at: now, balance: balance + missing, amount: missing }] };
      } else if (action === 'manual') {
        check(['scheduled','active'].includes(row.status) && row.record.automatic, 'Automatic payments are already off.', 409);
        row.record = { ...row.record, automatic: false, disabledAt: now };
      } else if (action === 'reset-signature') {
        check(row.status === 'signing', 'No pending signature.', 409);
        await File.destroy({ where: { loan_id: id, kind: 'signature' }, transaction });
        const record = { ...row.record, files: row.record.files.filter(f => f.kind !== 'signature') };
        for (const key of ['offer','acceptanceHash','signatureAt','automatic','initialAutomatic']) delete record[key];
        row.record = record;
        row.status = 'approved';
        row.challenge = null;
      } else if (action === 'tick' && row.status === 'scheduled' && now >= row.record.signedAt + DAY) {
        row.status = 'held';
        await queue(row, ['held'], transaction);
      } else {
        check(['pay','payoff','return-principal','tick'].includes(action), 'Unsupported operation.');
        const loan = data(row);
        const returningPrincipal = action === 'return-principal';
        if (returningPrincipal || action === 'payoff') {
          check(loan.status === 'active', 'This loan cannot accept payments.', 409);
          const { inCooling } = state(loan, now);
          if (returningPrincipal) {
            check(adminId, 'An administrator is required.', 403);
            check(inCooling, 'The interest-free cancellation window has closed.', 409);
          } else {
            check(!inCooling, 'Contact Support to request a return of principal.', 403);
          }
        }
        const balance = await balanceOf(userId, transaction);
        const { events } = settle(loan, balance, now, returningPrincipal ? 'payoff' : action, expected);
        if (!events.length) return { id, unchanged: true };
        const notices = [];
        for (const event of events) {
          const { kind, n, amount, balance } = event;
          await Ledger.create({ user_id: userId, loan_id: id, reference: [id, kind, n || 0].join('/'),
            kind, delta: kind === 'credit' ? amount : -amount, balance, posted_at: new Date(now) }, { transaction });
          if (kind === 'credit' || kind === 'return') notices.push(kind);
        }
        if (loan.status === 'closed') notices.push('closed');
        row.status = loan.status;
        row.record = { ...row.record, fundedAt: loan.fundedAt, closedAt: loan.closedAt, activity: loan.activity };
        await queue(row, notices, transaction);
      }
      await row.save({ transaction });
      if (action === 'return-principal') {
        await audit('RETURN_PRINCIPAL', id, adminId, { amount: expected.amount });
      } else {
        await audit(action.toUpperCase(), id);
      }
      return { id };
    });
    if (!result.unchanged) await deliver(id).catch(() => {});
    return result;
  }
  async function tick() {
    const rows = await Loan.findAll({ where: { [Op.or]: [
      { status: { [Op.in]: ['scheduled','active'] } }, { pending_mail: { [Op.ne]: null } },
    ] }, attributes: ['id','user_id','record','status','pending_mail'], order: [['createdAt','ASC'],['id','ASC']] });
    let errors = 0;
    for (const row of rows) {
      try {
        if (row.pending_mail?.length) await deliver(row.id);
        const r = row.record;
        const next = row.status === 'active' && r.automatic &&
          r.offer.rows[r.activity.filter(e => e.kind === 'payment').length];
        if ((row.status === 'scheduled' && r.creditAt <= clock()) ||
          (next && next.date <= indiaDate(clock()) && !r.activity.some(e => e.kind === 'return' && e.n === next.n))) {
          await change(row.user_id, row.id, 'tick');
        }
      } catch { errors++; }
    }
    return errors;
  }
  return { apply, profile, confirm, sign, resend, change, review, returnPrincipal, tick, deliver };
}
async function loanSummary(userId, now) {
  const rows = await Loan.findAll({ where: { user_id: userId, status: { [Op.in]: ['active','scheduled','closed'] } },
    attributes: ['id','product','status','amount','months','bps','record'], order: [['updatedAt','DESC']] });
  const sorted = rows.sort((a,b) => Number(a.status === 'closed') - Number(b.status === 'closed'));
  return { count: rows.length, loans: sorted.slice(0, 5).map(row => {
    const l = data(row);
    const summary = state(l, now);
    return { ref: ref(row.id), type: row.product, status: row.status, amount: row.amount, bps: row.bps,
      outstanding: summary.outstanding, due: summary.totalDue, overdue: summary.overdue, emi: l.offer.emi,
      last: summary.lastAt && indiaDate(summary.lastAt), lastAmount: summary.lastAmount,
      next: summary.nextDate, nextDue: summary.nextDue, returns: summary.returns };
  }) };
}
module.exports = { makeService, serialize, balanceOf, loanSummary, approvalBudget, policyHash, identity, eligible };
