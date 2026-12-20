'use strict';

// A loan applicant never receives a bank login, JWT, cookie or account lookup
// endpoint. Each pass only authorizes one application and its submission code.
const crypto = require('node:crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { Op } = require('sequelize');
const { Account, User, sequelize } = require('../models');
const { error } = require('../utils/apiResponse');
const { COOLDOWN_MS } = require('../utils/otpGuard');
const { sendLoanEmail } = require('../services/emailService');
const { check } = require('./policy');
const { permitted, tag } = require('./vault');
const { identity, eligible } = require('./service');
const { Access } = require('./models');
const { DAY } = require('./schedule');

const minute = 60000;
const invalidCode = 'That code is incorrect or expired. Check the account number and request a new code if needed.';
const expired = 'Your application session ended. Verify the account again.';
const equal = (a,b) => typeof a === 'string' && /^[a-f0-9]{64}$/.test(a) && crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
const subject = (u,a) => tag('loan-owner', u.id, u.customer_id, u.email, u.phone, a.id, a.account_number);
const accountFields = ['id','account_number','user_id','status','currency','activation_deposit_done','activation_deposit_due_at'];
const eligibilityFields = ['id','customer_id','email','phone','archived_at','account_status','setup_completed',
  'email_verified','kyc_status','locked_until','mpin_locked_until'];
const canApply = (u,a,now) => eligible(u,a,now) && permitted(u) && u.email &&
  !(u.locked_until > now || u.mpin_locked_until > now);
function token(kind) {
  const nonce = crypto.randomBytes(24).toString('hex');
  return nonce + tag('loan-access',kind,nonce);
}
// Reject fabricated handles before any database request.
function valid(value,kind) {
  return typeof value === 'string' && /^[a-f0-9]{112}$/.test(value) &&
    equal(value.slice(48),tag('loan-access',kind,value.slice(0,48)));
}
const limit = (name,max,windowMs,global = false) => rateLimit({
  windowMs, max, standardHeaders:true, legacyHeaders:false, requestPropertyName:name,
  ...(global ? {keyGenerator:()=>name} : {}),
  handler: (_req,res) => error(res,'Too many requests. Please wait before trying again.',429),
});

// Mount ahead of the general 10 MB body parsers. Upload bytes are only parsed
// after a verified pass. Requests already blocked for one IP must not use
// the shared lookup allowance for other customers.
function ingress() {
  const guard = express.Router();
  guard.use((req,res,next) => {
    res.set('Cache-Control','private, no-store');
    const origin = req.get('origin');
    const allowed = ['https://alisterbank.online','https://www.alisterbank.online',
      'capacitor://localhost','https://localhost',process.env.FRONTEND_URL];
    if (origin && !allowed.includes(origin) && process.env.NODE_ENV !== 'test')
      return error(res,'Open the loan form on the Alister website.',403);
    if (req.method !== 'POST') return error(res,'Use the loan form.',405);
    next();
  });
  guard.use(limit('loanNetwork',30,10*minute));
  guard.post('/start',limit('loanStarts',5,10*minute),limit('loanLookups',40,minute,true));
  guard.post('/verify',limit('loanAttempts',12,10*minute));
  guard.post('/submit',limit('loanUploads',5,10*minute));
  guard.use(limit('loanTotal',150,minute,true));
  guard.use((req,res,next) => {
    const upload = /^\/submit\/?$/i.test(req.path);
    if (!req.is(upload ? 'multipart/form-data' : 'application/json')) return error(res,'Check the request format.',415);
    if (Number(req.get('content-length')) > (upload ? 16 * 1024 * 1024 : 2048)) return error(res,'Request too large.',413);
    next();
  });
  guard.use(express.json({limit:2048,inflate:false}));
  return guard;
}

function createAccess({clock=Date.now,mail=sendLoanEmail}={}) {
  const recent = new Map();
  let pending = 0;
  async function deliver(number, ticket) {
    const account = await Account.findOne({where:{account_number:number},attributes:accountFields,logging:false});
    if (!account || account.account_number !== number) return;
    const delivery = await sequelize.transaction(async transaction => {
      const options = { transaction, lock:true, logging:false };
      // Serialize quota checks across workers and across all accounts of this customer.
      const user = await User.findByPk(account.user_id,{...options,attributes:eligibilityFields});
      const now = clock();
      if (!canApply(user,account,now)) return;
      const quotaKey = tag('loan-mail-quota',user.id);
      const quota = await Access.findByPk(quotaKey,options);
      const times = (quota?.data.times || []).filter(t => t > now - DAY);
      if (times.length >= 8 || times.filter(t=>t > now - 60*minute).length >= 3 ||
          times.some(t=>t > now - COOLDOWN_MS)) return;
      const code = String(crypto.randomInt(100000,1000000));
      const id = tag('loan-entry',ticket);
      const data = { owner:user.id, account:account.id, subject:subject(user,account),
        hash:tag('loan-code',ticket,code), attempts:0 };
      const limits = { data:{times:[...times,now],latest:id}, expires_at:new Date(now + DAY) };
      if (quota) await quota.update(limits,{transaction});
      else await Access.create({id:quotaKey,...limits},{transaction});
      await Access.create({id,data,expires_at:new Date(now+5*minute)},{transaction});
      return {email:user.email,code};
    });
    if (delivery) await mail(delivery.email,'Account verification','Confirm access to your loan form',
      'Enter this code on the loan form you opened to load your saved profile. It expires in five minutes. If you did not start this request, ignore this email. Never share the code.',delivery.code);
  }
  function begin(number) {
    check(typeof number==='string' && /^\d{8,20}$/.test(number),'Enter an account number with 8 to 20 digits.');
    const now=clock();
    const key=tag('loan-lookup',number);
    const ticket=token('lookup');
    for (const [k,until] of recent) if (until<=now) recent.delete(k);
    // Identical immediate response for eligible, unknown, throttled and inactive
    // accounts. The response never waits for the account query or SMTP.
    if (!recent.has(key) && pending < 8 && recent.size < 256) {
      recent.set(key, now+COOLDOWN_MS);
      pending++;
      setImmediate(() => deliver(number,ticket)
        .catch(()=>console.warn('Loan verification delivery unavailable.'))
        .finally(()=>{pending--;}));
    }
    return { ticket };
  }
  async function verify(ticket,code) {
    check(valid(ticket,'lookup') && typeof code==='string' && /^\d{6}$/.test(code),invalidCode,400);
    // A failed guess and a missing challenge do different amounts of DB work.
    // Pad failures outside the transaction without holding a connection.
    const respondAfter=Date.now()+200+crypto.randomInt(50);
    const id=tag('loan-entry',ticket);
    const result = await sequelize.transaction(async transaction => {
      const item=await Access.findByPk(id,{transaction,lock:true});
      const now=clock();
      if (!item || +item.expires_at<=now || item.data.attempts>=5) return;
      const data=item.data;
      if (!equal(data.hash,tag('loan-code',ticket,code))) {
        await item.update({data:{...data,attempts:data.attempts+1}},{transaction});
        return; // Commit failures so concurrent guesses share the same limit.
      }
      const quota=await Access.findByPk(tag('loan-mail-quota',data.owner),{transaction});
      const user=await User.findByPk(data.owner,{transaction,logging:false});
      const account=await Account.findByPk(data.account,{transaction,logging:false});
      await item.destroy({transaction});
      if (quota?.data.latest!==id || !canApply(user,account,now) || !equal(data.subject,subject(user,account))) return;
      const pass=token('application');
      await Access.create({id:tag('loan-pass',pass),expires_at:new Date(now+20*minute),
        data:{owner:user.id,subject:data.subject,loanId:null}},{transaction});
      return {pass,profile:identity(user,account)};
    });
    if (!result) {
      await new Promise(resolve=>setTimeout(resolve,Math.max(0,respondAfter-Date.now())));
      check(false,invalidCode,400);
    }
    return result;
  }
  async function permit(pass, submitting) {
    check(valid(pass,'application'),expired,403);
    const key=tag('loan-pass',pass);
    const entry=await Access.findByPk(key);
    check(entry && +entry.expires_at>clock() && Boolean(entry.data.loanId)!==submitting,expired,403);
    // The second check runs under the same locks and transaction as the loan
    // write. No posted ID or token can select a different application.
    async function authorize({user,account,row,transaction,now}) {
      const current=await Access.findByPk(key,{transaction,lock:true});
      check(current && +current.expires_at>now && row.status==='verifying' &&
        canApply(user,account,now) && equal(current.data.subject,subject(user,account)) &&
        current.data.loanId===(submitting ? null : row.id),expired,403);
      if (submitting) await current.update({data:{...current.data,loanId:row.id},
        expires_at:new Date(now+15*minute)},{transaction});
    }
    return {key,owner:entry.data.owner,loanId:entry.data.loanId,authorize};
  }
  const purge = () => Access.destroy({where:{expires_at:{[Op.lte]:new Date(clock())}}});
  return {begin,verify,permit,purge};
}
module.exports={createAccess,ingress};
