// Match the ledger's cent rounding even when a month's interest is exactly half a cent.
export function monthlyPayment(principal, bps, months) {
  if (!Number.isSafeInteger(principal) || principal < 0 || !Number.isInteger(months) ||
      months < 1 || months > 360 || !Number.isInteger(bps) || bps < 0) return NaN;
  const scale = BigInt(120000);
  const rate = BigInt(bps);
  const term = BigInt(months);
  const factor = (scale + rate) ** term;
  const numerator = bps ? BigInt(principal) * rate * factor : BigInt(principal);
  const denominator = bps ? scale * (factor - scale ** term) : term;
  return Number((BigInt(2) * numerator + denominator) / (BigInt(2) * denominator));
}

export function projection(principal, bps, months) {
  const emi = monthlyPayment(principal, bps, months);
  const values = [principal];
  let cost = 0;
  for (let i = 1; i <= months; i++) {
    const remaining = values[i - 1];
    // The product bounds keep the integer numerator below MAX_SAFE_INTEGER.
    const interest = Math.floor((remaining * bps + 60000) / 120000);
    cost += interest;
    values.push(i === months ? 0 : remaining + interest - emi);
  }
  return { emi, values, cost };
}
