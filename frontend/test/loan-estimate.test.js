import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projection, monthlyPayment } from '../src/loans/estimate.js';
import { products } from '../../backend/loans/policy.js';
import { schedule } from '../../backend/loans/schedule.js';

test('calculator and application match every installment in the ledger', () => {
  assert.equal(projection(1500000, 1099, 36).cost, 267635);
  assert.ok(Number.isNaN(monthlyPayment(100000, 1099, 0)));
  for (const { bps, maxMonths } of products) {
    for (const principal of [100000, 1500000, 8598731, 500000000]) {
      for (const term of [12, 19, 36, maxMonths]) {
        const plan = projection(principal, bps, term);
        const rows = schedule(principal, bps, term, '2028-01-31');
        assert.equal(plan.emi, rows[0].due);
        assert.equal(plan.cost, rows.reduce((sum, r) => sum + r.interest, 0));
        assert.deepEqual(plan.values.slice(1), rows.map(r => r.outstanding));
      }
    }
  }
});
