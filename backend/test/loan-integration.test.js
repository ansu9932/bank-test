'use strict';
// This suite must run in its own process against a disposable loopback schema.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const crypto = require('node:crypto');
const { once } = require('node:events');
const random = () => crypto.randomBytes(32).toString('hex');

async function fixture() {
  assert.equal(process.env.RUN_LOAN_MYSQL_TEST, 'disposable');
  Object.assign(process.env, { DB_HOST:'127.0.0.1', DB_PORT:'3339', DB_USER:'root', DB_PASS:'', DB_NAME:'loan_test_ledger',
    NODE_ENV:'test', JWT_SECRET:random(), LOAN_LEDGER_KEY:random() });
  const { sequelize, User, Account, AdminUser, AdminDevice, Session } = require('../models');
  const { Loan, Ledger, File } = require('../loans/models');
  const { adminProtect, generateAdminToken, generateToken } = require('../middleware/auth');
  const express = require('express');
  const [[connection]] = await sequelize.query('SELECT DATABASE() AS db, @@port AS port');
  assert.equal(connection.db,'loan_test_ledger');
  assert.equal(connection.port,3339);
  await sequelize.sync({ force:true, match:/^loan_test_ledger$/ });
  const tokens = [], accounts = [], users = [];
  for (const j of [1,2]) {
    const u = await User.create({ customer_id:'TEST000'+j,first_name:j===1?'Isha':'Sam',last_name:'Example',
      ...(j===1?{father_name:'Parent One',mother_name:'Parent Two',pan_number:'TESTP1234X'}:{}),
      email:'sample'+j+'@example.invalid',country:'India',phone:'900000001'+j,date_of_birth:'1992-01-20',
      gender:'female',address_line1:'Sample Road',city:'Bengaluru',state:'Karnataka',pincode:'560001',
      account_type:'savings',email_verified:true,kyc_status:'approved',account_status:'active',setup_completed:true });
    const a = await Account.create({account_number:'111111111111111'+j,user_id:u.id,ifsc_code:'DUMMY',
      account_type:'savings',currency:'USD',balance:250.05,available_balance:240.02,activation_deposit_done:true});
    const s = await Session.create({user_id:u.id,token_hash:random()});
    tokens.push(generateToken(u.id,s.id));
    accounts.push(a);
    users.push(u);
  }
  const admin = await AdminUser.create({ username:'fixture',email:'admin@example.invalid',password_hash:random(),
    full_name:'Test Reviewer',role:'admin' });
  const device = await AdminDevice.create({device_id:crypto.randomUUID(),status:'approved',allow_ip_roaming:true});
  const reviewer = generateAdminToken(admin.id,device.device_id);
  let now = Date.now();
  const inbox = [];
  const { customer, admin: adminRouter, service } = require('../loans/routes').build({clock:()=>now,
    mail:async (...m)=>{inbox.push(m);return {success:true}}});
  const app = express();
  app.use('/api/loans/access',require('../loans/access').ingress());
  app.use(express.json());
  app.use('/api/loans', customer);
  app.use('/api/admin/loans', adminProtect, adminRouter);
  const server = app.listen(0,'127.0.0.1');
  await once(server,'listening');
  const url = 'http://127.0.0.1:'+server.address().port;
  async function call(path, body, token = tokens[0],pass) {
    const multipart = body instanceof FormData;
    const r = await fetch(url+'/api/'+path, {method:body?'POST':'GET',headers:{
      ...(token?{authorization:'Bearer '+token}:{}), ...(pass?{'X-Loan-Access':pass}:{}),
      ...(!multipart?{'content-type':'application/json'}:{})},
      body:multipart?body:JSON.stringify(body)});
    if (!r.headers.get('content-type')?.includes('json')) return { status:r.status, bytes:Buffer.from(await r.arrayBuffer()) };
    const { data, message } = await r.json();
    return { status:r.status, data, message };
  }
  const image = await require('sharp')({create:{width:240,height:100,channels:3,background:'red'}}).png().toBuffer();
  const close = async () => {
    server.close();
    if (require.main !== module) await sequelize.close();
  };
  return { url, users, tokens, reviewer, accounts, Loan, Ledger, File, inbox, call, image, service,
    advance: ms => now+=ms, clock:()=>now, close };
}
module.exports = { fixture };
if (require.main === module && process.env.RUN_LOAN_MYSQL_TEST === 'disposable') {
  require('node:test').after(() => require('../models').sequelize.close());
}

if (require.main === module) test('isolated loan API from customer profile to signed contract, posting, EMI and verified chat',
  { skip:process.env.RUN_LOAN_MYSQL_TEST !== 'disposable' }, async t=>{
    const f = await fixture();
    t.after(f.close);
    const { call, accounts, inbox, reviewer, tokens, service, image, Ledger, File, Loan } = f;
    const admin = (suffix, body) => call('admin/loans'+suffix,body,reviewer);
    const ok = async p=>{ const r=await p; assert.equal(r.status,200,r.message);return r.data; };
    const upload = (input, ...files) => {
      const form = new FormData();
      form.set('form',JSON.stringify(input));
      for(const kind of files) form.set(kind,new Blob([image],{type:'image/png'}),'sample.png');
      return form;
    };
    const catalog = await ok(call('loans/catalog'));
    const accountNumber = accounts[0].account_number;
    process.env.LOAN_LEDGER_SCOPE = crypto.createHash('sha256').update(f.users[0].customer_id).digest('hex');
    assert.equal((await call('loans',undefined,tokens[1])).status,403);
    await ok(call('loans'));
    process.env.LOAN_LEDGER_SCOPE = 'all';
    await ok(call('loans',undefined,tokens[1]));
    assert.equal((await call('loans/profile',{accountNumber},tokens[1])).status,403);
    assert.equal((await call('loans/profile',{accountNumber},null)).status,401);
    assert.equal((await ok(call('loans/profile',{accountNumber}))).state,'Karnataka');
    const input = { product:'personal',months:12,amount:'10000',purpose:'Home repairs',income:'3000',
      incomeCurrency:'USD',residence:'India',commitments:'250',work:'Salaried',employer:'Example',accountNumber,
      accepted:catalog.version,policy:catalog.policy };
    const {id} = await ok(call('loans',upload(input,'incomeProof','statement')));
    const base = 'loans/'+id;
    assert.equal((await ok(admin(''))).items.length,0);
    assert.equal((await call(base,undefined,tokens[1])).status,404);
    assert.equal((await call(base+'/files/incomeProof',undefined,tokens[1])).status,404);
    assert.equal((await call('admin/loans/'+id,undefined,tokens[0])).status,403);
    assert.ok(!(await File.findOne()).encrypted.subarray(0,8).equals(image.subarray(0,8)));
    const code = inbox[0][4];
    assert.equal((await call(base+'/confirm',{code:'000000'})).status,400);
    assert.equal((await Loan.findByPk(id)).challenge.attempts,1);
    await ok(call(base+'/confirm',{code}));
    assert.equal((await call(base+'/confirm',{code})).status,409);
    assert.equal((await ok(admin(''))).items[0].amount,1000000);
    assert.equal((await admin('/'+id+'/files/incomeProof')).bytes[0],255);
    const review = ()=>admin('/'+id+'/review',{decision:'approve',reviewed:true});
    assert.deepEqual((await Promise.all([review(),review()])).map(x=>x.status).sort(),[200,409]);
    assert.match(inbox[2][2],/approved/);
    assert.match(inbox[2][3],/does not release funds/);
    assert.match(inbox[3][2],/agreement/);
    const offer = await ok(call(base));
    const sign = token=>call(base+'/sign',upload({token,kyc:true,agree:true,automatic:true},'signature'));
    assert.equal((await sign('bad')).status,409);
    await ok(sign(offer.offerToken));
    const second = inbox.at(-1)[4];
    if (second!==code) assert.equal((await call(base+'/confirm',{code})).status,400);
    await ok(call(base+'/confirm',{code:second}));
    const scheduledMail = inbox.find(([, , title]) => title === 'Agreement confirmed');
    assert.match(scheduledMail?.[3], /No funds move to your bank account/);
    f.advance(719999);
    await service.tick();
    assert.equal(await Ledger.count(),0);
    f.advance(1);
    await Promise.all([service.tick(),service.tick()]);
    assert.equal(await Ledger.count(),1);
    const postedMail = inbox.find(([, , title]) => title === 'Loan preview updated');
    assert.match(postedMail?.[3], /No funds were disbursed and no payment is due/);
    assert.equal((await ok(call('loans'))).balance,1000000);
    const row = await ok(call(base));
    const openReturn = { n:row.summary.nextN, amount:row.summary.payoff };
    assert.equal(row.summary.inCooling,true);
    assert.equal((await call(base+'/payoff',openReturn)).status,403);
    assert.equal((await call('admin/loans/'+id+'/return-principal',openReturn,tokens[0])).status,403);
    assert.equal((await call(base+'/return-principal',openReturn)).status,404);
    assert.equal(await Ledger.count(),1);
    const { instant, DELAY }=require('../loans/schedule');
    f.advance(instant(row.summary.nextDate,10)-f.clock());
    await Promise.all([service.tick(),service.tick()]);
    assert.equal(await Ledger.count(),2);
    const chat=await require('../services/whatsappAccounts').details({user:f.users[0],account:accounts[0]},16,f.clock());
    assert.equal(chat.loans[0].lastAmount,row.emi);
    assert.ok(!JSON.stringify(chat).includes('example.invalid'));
    const { answer, choice } = require('../../channel/bankingMenu');
    const summaryText = answer(choice('loan summary'),chat,false,'loan summary');
    assert.match(summaryText,/^Loans · \d+$/m);
    assert.ok(summaryText.includes(chat.loans[0].ref));
    assert.ok(summaryText.includes(chat.loans[0].last));
    assert.ok(summaryText.includes(chat.loans[0].next));
    assert.match(answer(choice('16'),chat,true,'16'),/अंतिम भुगतान/);
    assert.doesNotMatch(summaryText,/NaN|undefined|example.invalid/);
    assert.equal((await ok(admin(''))).items[0].fundedCount,1);
    f.advance(instant(row.offer.rows.at(-1).date,12)-f.clock());
    await service.tick();
    const late=await ok(call(base));
    assert.equal(late.summary.returns,1);
    const funding={amount:late.summary.totalDue-late.balance,n:late.summary.nextN};
    await ok(call(base+'/cover',funding));
    assert.equal((await call(base+'/cover',funding)).status,409);
    const { summary }=await ok(call(base));
    assert.equal((await admin('/'+id+'/return-principal',{n:summary.nextN,amount:summary.payoff})).status,409);
    await ok(call(base+'/payoff',{n:summary.nextN,amount:summary.payoff}));
    assert.equal((await ok(call(base))).status,'closed');
    assert.equal((await ok(call('loans'))).balance,0);
    assert.equal(Number((await accounts[0].reload()).balance),250.05);

    // Use the servicing fixture for a second agreement so setup doesn't consume
    // the shared HTTP OTP quota needed by the other integration cases.
    const { prepare } = require('../loans/vault');
    const docs = required => prepare(required.map(([fieldname]) => ({
      fieldname, mimetype:'image/png', buffer:image, size:image.length,
    })), required);
    const userId = f.users[0].id;
    const secondLoan = await service.apply(userId,input,await docs([['incomeProof','Income proof'],['statement','Bank statements']]));
    const nextBase = 'loans/'+secondLoan.id;
    const returnPath = '/'+secondLoan.id+'/return-principal';
    await ok(call(nextBase+'/confirm',{code:inbox.at(-1)[4]}));
    await ok(admin('/'+secondLoan.id+'/review',{decision:'approve',reviewed:true}));
    const nextOffer = await ok(call(nextBase));
    await service.sign(userId,secondLoan.id,{token:nextOffer.offerToken,kyc:true,agree:true,automatic:false},
      await docs([['signature','Signature']]));
    await ok(call(nextBase+'/confirm',{code:inbox.at(-1)[4]}));
    f.advance(DELAY);
    await service.tick();
    const returnable = await ok(call(nextBase));
    const request = { n:returnable.summary.nextN, amount:returnable.summary.payoff };
    assert.equal((await admin(returnPath,{...request,amount:request.amount+1})).status,409);
    assert.deepEqual((await Promise.all([admin(returnPath,request),admin(returnPath,request)])).map(r=>r.status).sort(),[200,409]);
    assert.equal((await ok(call(nextBase))).status,'closed');
    assert.equal(await Ledger.count({where:{loan_id:secondLoan.id,kind:'payoff'}}),1);
    assert.equal((await ok(call('loans'))).balance,0);
    const { AuditLog } = require('../models');
    const audit = await AuditLog.findOne({where:{entity_id:secondLoan.id,action:'LOAN_RETURN_PRINCIPAL'}});
    const approvalAudit = await AuditLog.findOne({where:{entity_id:secondLoan.id,action:'LOAN_APPROVED'}});
    assert.equal(audit.admin_id,approvalAudit.admin_id);
    assert.equal(audit.new_values.amount,request.amount);
    assert.equal(Number((await accounts[0].reload()).available_balance),240.02);
  });

if (require.main === module) test('loan approval capacity is reserved across simultaneous reviews and released on cancellation',
  { skip:process.env.RUN_LOAN_MYSQL_TEST !== 'disposable' }, async t => {
    const f = await fixture();
    t.after(f.close);
    const { AppSetting } = require('../models');
    const ok = async promise => {
      const result = await promise;
      assert.equal(result.status, 200, result.message);
      return result.data;
    };
    const admin = (path = '', body) => f.call('admin/loans' + path, body, f.reviewer);
    assert.deepEqual((await ok(admin())).budget, { limit: 1_000_000_000_000, committed: 0, remaining: 1_000_000_000_000 });
    await AppSetting.create({ key: 'loan_approval_limit_usd_cents', value: '1500000' });
    const catalog = await ok(f.call('loans/catalog'));
    const ids = [];
    for (const [index, account] of f.accounts.entries()) {
      const form = new FormData();
      form.set('form', JSON.stringify({
        product: 'personal', months: 12, amount: '10000', purpose: 'Home repairs', income: '3000',
        incomeCurrency: 'USD', residence: 'India', commitments: '0', work: 'Salaried', employer: 'Example',
        accountNumber: account.account_number, accepted: catalog.version, policy: catalog.policy,
      }));
      for (const kind of ['incomeProof', 'statement']) {
        form.set(kind, new Blob([f.image], { type: 'image/png' }), 'sample.png');
      }
      const { id } = await ok(f.call('loans', form, f.tokens[index]));
      await ok(f.call('loans/' + id + '/confirm', { code: f.inbox.at(-1)[4] }, f.tokens[index]));
      ids.push(id);
    }
    const approve = id => admin('/' + id + '/review', { decision: 'approve', reviewed: true });
    const decisions = await Promise.all(ids.map(approve));
    assert.deepEqual(decisions.map(item => item.status).sort(), [200, 409]);
    const approved = decisions.findIndex(item => item.status === 200);
    assert.match(decisions[1 - approved].message, /remaining loan approval capacity/);
    assert.deepEqual((await ok(admin())).budget, { limit: 1500000, committed: 1000000, remaining: 500000 });
    await ok(f.call('loans/' + ids[approved] + '/cancel', {}, f.tokens[approved]));
    assert.deepEqual((await ok(admin())).budget, { limit: 1500000, committed: 0, remaining: 1500000 });
    await ok(approve(ids[1 - approved]));
    assert.equal(await f.Ledger.count(), 0);
  });

const waitForMail = async (box,n) => {
  for(let i=0;i<150 && box.length<n;i++) await new Promise(r=>setTimeout(r,10));
  assert.equal(box.length,n);
  return box[n-1][4];
};

if (require.main === module) test('number-first application discloses data only after one-time proof and never issues a bank session',
  { skip:process.env.RUN_LOAN_MYSQL_TEST !== 'disposable' },async t=>{
    const f=await fixture();
    t.after(f.close);
    const { inbox,accounts,call,Loan,File,image }=f;
    const { Session }=require('../models');
    const sessions=await Session.count();
    const accountNumber=accounts[0].account_number;
    const guest=(action,body,pass)=>call('loans/access/'+action,body,null,pass);
    const good=async p=>{const r=await p;assert.equal(r.status,200,r.message);return r.data};
    assert.equal((await guest('start',{accountNumber:'abc'})).status,422);
    const unknown=await good(guest('start',{accountNumber:'1111111111118888'}));
    const {ticket}=await good(guest('start',{accountNumber}));
    assert.deepEqual(Object.keys(unknown),['ticket']);
    assert.equal(ticket.length,unknown.ticket.length);
    assert.notEqual(unknown.ticket,ticket);
    const code=await waitForMail(inbox,1);
    assert.equal(inbox[0][0],f.users[0].email);
    const bad=await guest('verify',{ticket,code:'000000'});
    const missing=await guest('verify',{ticket:unknown.ticket,code});
    assert.equal(bad.status,400);
    assert.equal(missing.status,400);
    assert.equal(missing.message,bad.message);
    const duplicate=await Promise.all([guest('verify',{ticket,code}),guest('verify',{ticket,code})]);
    assert.deepEqual(duplicate.map(r=>r.status).sort(),[200,400]);
    const {pass,profile}=duplicate.find(r=>r.status===200).data;
    assert.equal(profile.name,'Isha Example');
    assert.equal(profile.fatherName,'Parent One');
    assert.equal(profile.motherName,'Parent Two');
    assert.equal(profile.panMasked,'••••••234X');
    assert.match(profile.address,/Bengaluru/);
    assert.doesNotMatch(JSON.stringify(profile),/TESTP1234X|1111111111111111/);
    assert.equal((await call('loans',undefined,null,pass)).status,401);
    assert.equal((await call('admin/loans',undefined,null,pass)).status,401);
    const cat=await good(call('loans/catalog',undefined,null));
    const upload=number=>{
      const form=new FormData();
      form.set('form',JSON.stringify({accountNumber:number,product:'personal',amount:'15000',months:36,
        employer:'Example works',purpose:'Home repairs',income:'2000',commitments:'0',residence:'India',
        work:'Salaried',incomeCurrency:'USD',accepted:cat.version,policy:cat.policy,fatherName:'Ignored',panMasked:'Ignored'}));
      for(const kind of ['incomeProof','statement'])form.set(kind,new Blob([image],{type:'image/png'}),'input.png');
      return form;
    };
    assert.equal((await guest('submit',upload(accountNumber),ticket)).status,403);
    assert.equal((await guest('submit',upload(accounts[1].account_number),pass)).status,403);
    assert.equal(await File.count(),0);
    const result=await good(guest('submit',upload(accountNumber),pass));
    assert.equal((await guest('submit',upload(accountNumber),pass)).status,403);
    assert.equal((await Loan.findByPk(result.id)).status,'verifying');
    assert.equal((await guest('resend',{},pass)).status,429);
    const second=await waitForMail(inbox,2);
    if (second!==code) assert.equal((await guest('confirm',{code},pass)).status,400);
    await good(guest('confirm',{code:second},pass));
    assert.equal((await Loan.findByPk(result.id)).status,'submitted');
    const registered=await good(call('admin/loans/'+result.id,undefined,f.reviewer));
    assert.equal(registered.form.profile.fatherName,profile.fatherName);
    assert.equal(registered.form.profile.panMasked,profile.panMasked);
    assert.doesNotMatch(JSON.stringify(registered),/TESTP1234X/);
    assert.equal((await guest('confirm',{code:second},pass)).status,403);
    assert.equal(await Session.count(),sessions);
    f.advance(16*60000);
    assert.equal((await guest('resend',{},pass)).status,403);
  });

if (require.main === module) test('public intake limits lookups, code guesses and replays across verification changes',
  { skip:process.env.RUN_LOAN_MYSQL_TEST !== 'disposable' },async t=>{
    const f=await fixture();
    t.after(f.close);
    const { inbox,accounts,call,users,advance }=f;
    const number=accounts[0].account_number;
    const start=()=>call('loans/access/start',{accountNumber:number},null);
    const verify=(ticket,code)=>call('loans/access/verify',{ticket,code},null);
    const ticket=(await start()).data.ticket;
    const code=await waitForMail(inbox,1);
    assert.equal((await start()).status,200);
    for(let i=0;i<5;i++)assert.equal((await verify(ticket,'000000')).status,400);
    assert.equal((await verify(ticket,code)).status,400);
    assert.equal(inbox.length,1);
    advance(61000);
    const expired=(await start()).data.ticket;
    const code2=await waitForMail(inbox,2);
    advance(301000);
    assert.equal((await verify(expired,code2)).status,400);
    const changed=(await start()).data.ticket;
    const code3=await waitForMail(inbox,3);
    await users[0].update({email:'other@example.invalid'});
    assert.equal((await verify(changed,code3)).status,400);
    advance(61000);
    assert.equal((await start()).status,200);
    assert.equal((await start()).status,429);
    await new Promise(resolve=>setTimeout(resolve,75));
    assert.equal(inbox.length,3);
  });

if (require.main === module) test('public form rejects oversized input and invalid uploads before file handling, and rechecks account status',
  { skip:process.env.RUN_LOAN_MYSQL_TEST !== 'disposable' },async t=>{
    const f=await fixture();
    t.after(f.close);
    const guest=(action,body,pass)=>f.call('loans/access/'+action,body,null,pass);
    assert.equal((await guest('start',{accountNumber:'1'.repeat(2049)})).status,413);
    assert.equal((await guest('submit',{})).status,415);
    const body=new FormData();
    body.set('form','{}');
    assert.equal((await guest('submit',body)).status,403);
    assert.equal((await guest('submit',body,'0'.repeat(112))).status,403);
    const accountNumber=f.accounts[0].account_number;
    const {ticket}=(await guest('start',{accountNumber})).data;
    const code=await waitForMail(f.inbox,1);
    await f.users[0].update({locked_until:new Date(f.clock()+60000)});
    const locked=await guest('verify',{ticket,code});
    assert.equal(locked.status,400);
    assert.equal(locked.data?.profile,undefined);
    f.advance(61000);
    const fresh=(await guest('start',{accountNumber})).data;
    const verified=await guest('verify',{ticket:fresh.ticket,code:await waitForMail(f.inbox,2)});
    assert.equal(verified.status,200);
    f.advance(20*60000);
    assert.equal((await guest('submit',body,verified.data.pass)).status,403);
    assert.equal(await f.File.count(),0);
    assert.equal(await f.Loan.count(),0);
  });
