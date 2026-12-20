'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { products, cents, application, version } = require('../loans/policy');
const { quote, instant, state, settle, schedule, monthAfter, DAY, DELAY } = require('../loans/schedule');
const { choice, answer } = require('../../channel/bankingMenu');
const { prepare, seal, open } = require('../loans/vault');
const anchor = '2028-01-31', at = instant(anchor, 12);
function loan(automatic = true) {
  const row = { amount: 120000, bps: 1200, months: 12, automatic, status: 'scheduled', creditAt: at, activity: [] };
  row.offer = quote(row, at - DELAY);
  return row;
}
test('USD exact cents, typed products and Indian month-end dates', () => {
  assert.equal(cents('123456.09'), 12345609);
  for (const value of ['0.001','1e5','-2','-0','1,000','10000.999','Infinity']) assert.throws(() => cents(value));
  assert.equal(monthAfter(anchor, 1), '2028-02-29');
  assert.equal(monthAfter(anchor, 2), '2028-03-31');
  assert.equal(monthAfter('2028-02-29', 12), '2029-02-28');
  assert.throws(() => application({ accepted: version, product: 'fake' }));
  for (const p of products) {
    for (const amount of [100000, 500000000, 3500019]) {
      const q = quote({ amount, months: p.maxMonths, bps: p.bps }, at);
      assert.equal(q.rows.at(-1).outstanding, 0);
      assert.equal(q.rows.reduce((sum,r) => sum + r.principal,0), amount);
      assert.equal(q.rows.reduce((sum,r) => sum + r.due,0), q.total);
      assert.ok(Math.abs(q.apr - p.bps / 100) < .01);
    }
  }
  assert.deepEqual(schedule(100000, 0, 3, anchor).map(r => r.due), [33333,33333,33334]);
  assert.equal(loan().offer.emi, 10662);
});
test('posting, returns, catch-up, fees and replayed clicks cannot double post', () => {
  const l = loan(), day = l.offer.rows[0].date;
  assert.equal(settle(l, 0, at-1).events.length, 0);
  assert.equal(settle(l, 0, at).balance, 120000);
  assert.equal(settle(l, 120000, at).events.length, 0);
  assert.equal(settle(l, 0, instant(day,10)-1).events.length, 0);
  const bounce = settle(l, -50, instant(day,10));
  assert.equal(bounce.balance, -50);
  assert.equal(bounce.events[0].fee,500);
  const late = instant(day) + DAY;
  assert.equal(settle(l, 0, late).events.length,0);
  const s = state(l,late);
  assert.equal(s.overdue, 11162);
  assert.equal(s.returns,1);
  const p = { n: 1, amount: s.nextDue };
  assert.throws(() => settle(l,0,late,'pay',p));
  assert.equal(settle(l,20000,late,'pay',p).balance,8838);
  assert.throws(() => settle(l,20000,late,'pay',p));
  assert.equal(state(l,late).overdue,0);
  assert.equal(state(l,late).lastAt,late);
  assert.equal(state(l,late).outstanding,120000 - l.offer.rows[0].principal);
  settle(l,200000,instant(l.offer.rows.at(-1).date,12));
  assert.equal(l.status, 'closed');
  assert.equal(state(l,instant(l.offer.rows.at(-1).date,12)).outstanding,0);
});
test('manual repayments accrue no bounce fees and early cancellation waives interest', () => {
  const l = loan(false);
  settle(l,0,at);
  assert.equal(state(l,at + 13 * DAY).payoff,120000);
  assert.ok(state(l,at + 14 * DAY).payoff > 120000);
  settle(l,0,at + 45 * DAY);
  assert.equal(state(l,at + 45 * DAY).returns,0);
  assert.equal(state(l,at + 45 * DAY).overdue,l.offer.emi);
  const first = loan(false);
  settle(first,0,at);
  settle(first,120000,at,'payoff',{ n: 1, amount: 120000 });
  assert.equal(first.status,'closed');
  assert.throws(() => settle(first,120000,at,'payoff',{ n: 1, amount: 120000 }));
});
test('loan summary is bounded and displays next EMI, previous payment and overdue separately', () => {
  for (const w of ['16','loan summary','ऋण','my loans']) assert.equal(choice(w),16);
  const sample = { ref:'LN-ABCDEFGH',type:'personal',status:'active',amount:250000,bps:1050,outstanding:165000,
    emi:12099,last:'2026-01-31',lastAmount:12099,due:12599,overdue:12599,next:'2026-02-28',nextDue:12599,returns:1 };
  const reply = answer(16,{count:1,loans:[sample]},false);
  assert.match(reply,/2026-01-31/);
  assert.match(reply,/Overdue \$125.99/);
  assert.match(reply,/2026-02-28/);
  assert.match(reply,/10.50%/);
  assert.match(answer(16, { loans:[] }, true), /ऋण/);
});
test('tampered evidence, wrong file association and mislabeled uploads fail closed',async()=>{
  process.env.NODE_ENV='test';
  process.env.LOAN_LEDGER_KEY = require('node:crypto').randomBytes(32).toString('hex');
  const b = seal('sensitive','id/file');
  assert.throws(()=>open(b,'another/file'));
  b[b.length-1] ^= 1;
  assert.throws(()=>open(b,'id/file'));
  const file = { size: 10, mimetype:'image/jpeg',fieldname:'signature',buffer:Buffer.from('<html>fake</html>') };
  await assert.rejects(prepare([file],[['signature','Signature']]));
  await assert.rejects(prepare([{...file,mimetype:'application/pdf'}],[['signature','Signature']]));
});

test('loan agreements keep signing, cancellation and funding disclosures on the wire',()=>{
  const clauses=JSON.parse(JSON.stringify(require('../loans/policy').clauses));
  assert.ok(clauses.every(c=>Array.isArray(c)&&c.length===2&&c.every(Boolean)));
  const byHeading=Object.fromEntries(clauses);
  assert.match(byHeading.Scope,/No funds are disbursed and no payment is owed/);
  assert.match(byHeading['Signing and settlement'],/12 minutes/);
  assert.match(byHeading['Cancellation and early repayment'],/14 calendar days/);
});
