'use strict';

const { check } = require('./policy');
const DAY = 86400000;
const DELAY = 12 * 60000;
const indiaDate = ms => new Date(ms + 330 * 60000).toISOString().slice(0, 10);
const instant = (day, hour = 0) => Date.parse(day + 'T00:00:00+05:30') + hour * 3600000;
function monthAfter(day, offset) {
  const [year, month, date] = day.split('-').map(Number);
  const end = new Date(Date.UTC(year, month + offset, 0));
  end.setUTCDate(Math.min(date, end.getUTCDate()));
  return end.toISOString().slice(0, 10);
}
// Round positive half-cents up. Evaluate the annuity as a rational number so
// floating-point exponentiation cannot move a payment across a rounding boundary.
const round = (x, y) => Number((2n * x + y) / (2n * y));
function schedule(amount, bps, months, anchor) {
  check(Number.isSafeInteger(amount) && amount > 0 && Number.isInteger(bps) && bps >= 0 && bps <= 3000 &&
    Number.isInteger(months) && months > 0 && months <= 360, 'Invalid loan terms.');
  const p = BigInt(amount), r = BigInt(bps), scale = 120000n, n = BigInt(months);
  const factor = (scale + r) ** n;
  const emi = bps ? round(p * r * factor, scale * (factor - scale ** n)) : round(p, n);
  let outstanding = amount;
  const rows = [];
  for (let i = 1; i <= months; i++) {
    const interest = round(BigInt(outstanding) * r, scale);
    const principal = i === months ? outstanding : emi - interest;
    check(principal > 0 && principal <= outstanding, 'Term too long for this principal.');
    outstanding -= principal;
    rows.push({ n: i, date: monthAfter(anchor, i), principal, interest, due: principal + interest, outstanding });
  }
  return rows;
}
function quote(loan, now) {
  const anchor = indiaDate(now);
  const rows = schedule(loan.amount, loan.bps, loan.months, anchor);
  const interest = rows.reduce((sum, row) => sum + row.interest, 0);
  const total = loan.amount + interest;
  let low = 0, high = 1;
  for (let i = 0; i < 55; i++) {
    const rate = (low + high) / 2;
    const value = rows.reduceRight((npv, row) => (npv + row.due) / (1 + rate), 0);
    if (value > loan.amount) low = rate;
    else high = rate;
  }
  return { anchor, rows, emi: rows[0].due, interest, total, apr: Number((low * 1200).toFixed(4)),
    effective: Number((100 * ((1 + low) ** 12 - 1)).toFixed(4)), bounceFee: 500 };
}
function state(loan, now) {
  const rows = loan.offer?.rows || [];
  const entries = loan.activity || [];
  const paid = new Map(entries.filter(e => e.kind === 'payment').map(e => [e.n, e.at]));
  const returned = new Map(entries.filter(e => e.kind === 'return').map(e => [e.n, e]));
  const last = entries.filter(e => ['payment', 'payoff'].includes(e.kind)).at(-1);
  const active = loan.status === 'active';
  const today = indiaDate(now);
  const list = rows.map(row => {
    const settled = paid.get(row.n);
    const fee = returned.get(row.n)?.fee || 0;
    const status = settled ? 'paid' : loan.status === 'closed' ? 'settled' : !active ? 'planned' :
      row.date < today ? 'overdue' : row.date === today ? 'due' : 'upcoming';
    return { ...row, status, paidAt: settled, fee, returnedAt: returned.get(row.n)?.at, payable: row.due + fee };
  });
  const unpaid = active ? list.filter(r => !paid.has(r.n)) : [];
  const next = unpaid[0];
  const due = unpaid.filter(row => row.date <= today);
  const outstanding = unpaid.reduce((sum, row) => sum + row.principal, 0);
  const totalDue = due.reduce((sum, row) => sum + row.payable, 0);
  const overdue = due.filter(r => r.status === 'overdue').reduce((sum, r) => sum + r.payable, 0);
  const inCooling = active && now < loan.fundedAt + 14 * DAY;
  const future = unpaid[due.length];
  let earned = due.reduce((sum, row) => sum + row.interest + row.fee, 0);
  if (future) {
    const start = future.n === 1 ? indiaDate(loan.fundedAt) : rows[future.n - 2].date;
    const length = instant(future.date) - instant(start);
    if (length > 0) earned += round(BigInt(future.interest) * BigInt(Math.max(0, instant(today) - instant(start))), BigInt(length));
  }
  return { rows: list, lastAt: last?.at || null, lastAmount: last?.amount || 0, outstanding, totalDue, overdue,
    payoff: outstanding + (inCooling ? 0 : earned), inCooling, nextDate: next?.date || null, nextDue: next?.payable || 0,
    nextN: next?.n, returns: returned.size, paidCount: paid.size, nextAttempt: next?.returnedAt ? null : next?.date };
}

// Pure transitions run under the owning customer's account lock. No debit here
// touches a savings account. Each posting carries a unique business reference.
function settle(loan, balance, now, action = 'tick', expected = {}) {
  const events = [];
  const record = e => events.push({ ...e, at: now, balance });
  if (loan.status === 'scheduled' && loan.creditAt <= now) {
    check(now < loan.creditAt + DAY - DELAY, 'Credit overdue. Please contact support.', 409);
    balance += loan.amount;
    loan.status = 'active';
    loan.fundedAt = now;
    record({ kind: 'credit', amount: loan.amount });
  }
  if (loan.status === 'active') {
    let summary = state(loan, now);
    if (action === 'tick' && loan.automatic) {
      for (const row of summary.rows) {
        if (row.paidAt || row.returnedAt || instant(row.date, 10) > now) continue;
        // Never consume a later installment while an earlier one is unpaid.
        if (row.n !== summary.nextN) break;
        if (balance < row.due) {
          record({ kind: 'return', n: row.n, amount: 0, fee: loan.offer.bounceFee });
          break;
        }
        balance -= row.due;
        record({ kind: 'payment', n: row.n, amount: row.due });
        summary.nextN++;
      }
    } else if (action === 'pay' || action === 'payoff') {
      const full = action === 'payoff';
      const amount = full ? summary.payoff : summary.nextDue;
      check(full || summary.totalDue, 'There is no installment due yet.', 409);
      check(expected.amount === amount && expected.n === summary.nextN, 'Refresh the loan before paying.', 409);
      check(balance >= amount, 'Your preview balance is too low to record this installment.', 409);
      balance -= amount;
      record({ kind: full ? 'payoff' : 'payment', n: summary.nextN, amount });
      if (full) loan.status = 'closed';
    }
  } else check(action === 'tick', 'This loan cannot accept payments.', 409);
  loan.activity = [...loan.activity, ...events];
  if (loan.status === 'active' && events.some(e => e.kind === 'payment' && e.n === loan.months)) loan.status = 'closed';
  if (loan.status === 'closed') loan.closedAt = now;
  return { balance, events };
}
module.exports = { DAY, DELAY, indiaDate, instant, monthAfter, schedule, quote, state, settle };
