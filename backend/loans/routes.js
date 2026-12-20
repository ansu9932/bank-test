'use strict';
const express = require('express');
const { Op } = require('sequelize');
const { protect, requireActiveAccount, requireRole } = require('../middleware/auth');
const { otpLimiter } = require('../middleware/security');
const { createAuditLog } = require('../middleware/auditLogger');
const { success, error } = require('../utils/apiResponse');
const { products, common, clauses, application, version, check } = require('./policy');
const { enabled, permitted, receive, prepare, open, digest } = require('./vault');
const { makeService, serialize, balanceOf, loanCredits, policyHash } = require('./service');
const { Loan, File } = require('./models');
const { DAY } = require('./schedule');
const { createAccess } = require('./access');

const route = fn => async (req,res) => {
  try {
    const payload = await fn(req, res);
    if (!res.headersSent) success(res, payload);
  } catch (e) {
    if (!res.headersSent) error(res, e.loanStatus ? e.message : 'Could not complete the loan request. Please try again.', e.loanStatus || 500);
  }
};
function parse(req) {
  try { return JSON.parse(req.body.form); }
  catch { check(false, 'Check the loan form.'); }
}
function build({ clock = Date.now, mail } = {}) {
  const service = makeService({ clock, mail });
  const access = createAccess({ clock, mail });
  const customer = express.Router(), admin = express.Router();
  const availability = (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (!enabled()) return error(res, 'Loan applications are not enabled on this server.', 503);
    next();
  };
  customer.get('/catalog', (req, res) => success(res, { products, common, clauses, version, policy: policyHash, enabled: enabled() }));
  customer.get('/credits', protect, route(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    if (req.user.account_status !== 'active' || !permitted(req.user)) return { testBalance: 0, credits: [] };
    return loanCredits(req.user.id);
  }));
  // Only the application flow accepts a loan pass. No customer session is
  // created and servicer, document, agreement and admin routes stay protected.
  const guest = express.Router();
  // Bound the number of in-memory multipart parsers and image decoders.
  // A disconnected client must not hold a slot for the life of the worker.
  const uploads = new Set();
  customer.use('/access', availability, guest);
  guest.post('/start', route(req => access.begin(req.body?.accountNumber)));
  guest.post('/verify', route(req => access.verify(req.body?.ticket,req.body?.code)));
  guest.post('/submit', async (req,res,next) => {
    try {
      req.loanPass = await access.permit(req.get('X-Loan-Access'),true);
      if (res.destroyed) return;
      const key = req.loanPass.key;
      if (uploads.size >= 3 || uploads.has(key)) {
        res.set('Retry-After','10');
        return error(res,'An upload is in progress. Please try again in a few seconds.',429);
      }
      uploads.add(key);
      res.once('close',()=>uploads.delete(key));
      next();
    } catch (e) {
      error(res,e.loanStatus ? e.message : 'Unable to check your session.',e.loanStatus || 503);
    }
  }, receive, route(async req => {
    const input = parse(req);
    const files = await prepare(req.files, application(input).documents);
    return service.apply(req.loanPass.owner,input,files,req.loanPass.authorize);
  }));
  guest.post('/confirm', route(async req => {
    const { owner,loanId,authorize }=await access.permit(req.get('X-Loan-Access'),false);
    return service.confirm(owner,loanId,req.body?.code,authorize);
  }));
  guest.post('/resend', route(async req => {
    const { owner,loanId,authorize }=await access.permit(req.get('X-Loan-Access'),false);
    return service.resend(owner,loanId,authorize);
  }));
  guest.use((_req,res) => error(res,'Unknown application step.',404));
  customer.use(availability, protect, requireActiveAccount, (req, res, next) =>
    permitted(req.user) ? next() : error(res, 'The loan simulation is unavailable for this account.', 403));
  admin.use(availability, requireRole('super_admin','admin'));
  customer.post('/profile', route(req => service.profile(req.user.id, req.body.accountNumber)));
  customer.get('/', route(async req => {
    const id = req.user.id;
    const loans = await Loan.findAll({ where: { user_id: id }, order: [['createdAt','DESC']] });
    const balance = await balanceOf(id);
    return { balance, items: loans.map(l => serialize(l, clock())) };
  }));
  customer.post('/', otpLimiter, receive, route(async req => {
    const input = parse(req);
    const files = await prepare(req.files, application(input).documents);
    return service.apply(req.user.id, input, files);
  }));
  customer.post('/:id/sign', otpLimiter, receive, route(async req =>
    service.sign(req.user.id, req.params.id, parse(req), await prepare(req.files, [['signature','Signature']]))));
  customer.post('/:id/confirm', route(req => service.confirm(req.user.id, req.params.id, req.body.code)));
  customer.post('/:id/resend', otpLimiter, route(req => service.resend(req.user.id, req.params.id)));
  for (const op of ['pay','payoff','cover','manual','reset-signature','cancel']) {
    customer.post('/:id/' + op, route(req => service.change(req.user.id, req.params.id, op, req.body)));
  }
  const find = async (req, reviewer) => {
    const where = { id: req.params.id, ...(reviewer ? { status: { [Op.notIn]: ['verifying','cancelled'] } } : { user_id: req.user.id }) };
    const row = await Loan.findOne({ where });
    check(row, 'Application unavailable.', 404);
    return row;
  };
  for (const router of [customer, admin]) {
    const reviewer = router === admin;
    router.get('/:id', route(async req => {
      const row = await find(req, reviewer);
      return { ...serialize(row, clock(), reviewer, true), balance: await balanceOf(row.user_id) };
    }));
    router.get('/:id/files/:kind', route(async (req, res) => {
      const row = await find(req, reviewer);
      const kind = req.params.kind;
      const meta = row.record.files.find(f => f.kind === kind);
      check(meta && (kind !== 'signature' || row.record.signedAt), 'Document unavailable.', 404);
      const file = await File.findOne({ where: { loan_id: row.id, kind } });
      check(file, 'Document unavailable.', 404);
      const bytes = open(file.encrypted, row.id + '/' + kind);
      check(digest(bytes) === meta.checksum, 'The document integrity check failed.', 409);
      await createAuditLog({ userId: row.user_id, adminId: req.admin?.id, action: 'LOAN_DOCUMENT_READ',
        entityType: 'Loan', entityId: row.id, newValues: { kind }, ipAddress: req.ip });
      res.set({ 'Content-Type': file.content_type, 'X-Content-Type-Options':'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Content-Disposition': 'attachment; filename="' + kind + (file.content_type === 'application/pdf' ? '.pdf' : '.jpg') + '"' });
      res.send(bytes);
    }));
  }
  admin.get('/', route(async () => {
    const rows = await Loan.findAll({ where: { status: { [Op.notIn]: ['verifying','cancelled'] } }, order: [['createdAt','DESC']] });
    const count = new Map();
    for (const row of rows) if (row.record.fundedAt) count.set(row.user_id, (count.get(row.user_id) || 0) + 1);
    return { items: rows.map(l => ({ ...serialize(l, clock(), true), fundedCount: count.get(l.user_id) || 0 })) };
  }));
  admin.post('/:id/review', route(req => service.review(req.params.id, req.admin.id, req.body)));
  let busy = false;
  const run = async () => {
    if (!enabled() || busy) return;
    busy = true;
    try {
      if (await service.tick()) console.warn('Some loan postings need review.');
      await access.purge();
      await Loan.destroy({ where: { status: 'verifying', createdAt: { [Op.lt]: new Date(clock() - DAY) } } });
    } catch { console.warn('Loan processing delayed. Retrying.'); }
    finally { busy = false; }
  };
  return { customer, admin, service, start() { if (enabled()) { run(); setInterval(run, 30000).unref(); } } };
}
module.exports = { build };
