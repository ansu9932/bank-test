'use strict';

// Product parameters are illustrative USD test-ledger policies, never rate feeds.
const products = [
  ['personal', 'Personal', 1099, 60, 'Purpose and income', [], []],
  ['business', 'Business', 1150, 84, 'Business growth or working capital',
    [['entity','Legal business name'],['structure','Entity type'],['industry','Industry'],['years','Years trading','years'],['turnover','Annual turnover in USD','money'],['gst','GST registration status']],
    [['registration','Registration and authority to borrow'],['financials','Two years of tax returns, P&L and balance sheets'],['gstReturns','GST returns if registered']]],
  ['home', 'Home', 850, 360, 'Purchase or construction',
    [['property','Property city and type'],['cost','Property value in USD','money'],['deposit','Own contribution in USD','zero']],
    [['propertyProof','Sale agreement, title and plan']]],
  ['car', 'Vehicle', 875, 84, 'New or used vehicle',
    [['vehicle','Make, model and year'],['cost','On-road cost in USD','money'],['deposit','Down payment in USD','zero']],
    [['quote','Dealer quotation or sale invoice']]],
  ['education', 'Education', 900, 180, 'Study expenses with monthly repayment',
    [['school','Institution and country'],['course','Course and duration'],['cost','Total study cost in USD','money'],['deposit','Scholarship or own funds in USD','zero']],
    [['admission','Admission letter and fee schedule'],['grades','Academic records']]],
  ['gold', 'Gold', 950, 36, 'Gold-backed borrowing estimate',
    [['asset','Article and purity'],['weight','Net weight in grams','money'],['cost','Appraisal in USD','money']],
    [['ownership','Ownership declaration and appraisal']]],
].map(([key, label, bps, maxMonths, description, fields, documents]) =>
  ({ key, label, bps, maxMonths, description, fields, documents }));
const common = [
  ['incomeProof','Income proof'],
  ['statement','Six months of bank statements'],
];
const version = 'USD-3';
const clauses = [
  ['Account and purpose', 'The applicant must own a verified Alister account. Apply only for yourself or an entity you may represent. Give accurate income, liabilities and purpose. Notify us through Support if circumstances change. Approval requires review and may be declined with reasons.'],
  ['Scope', 'This loan preview is for illustration. No funds are disbursed and no payment is owed. You cannot withdraw or transfer the amounts shown. No lien, guarantee or credit bureau record is created. Use fictional documents and a fictional signature. Never pay to apply.'],
  ['Review and privacy', 'We use your verified account details and submitted evidence for review, servicing, notices and dispute handling. Authorized reviewers can open the evidence. You can cancel before posting and request correction or deletion through Support. Never upload Aadhaar numbers, credentials or unrelated personal records.'],
  ['Price and currency', 'Amounts are US dollars. Interest is fixed and calculated monthly on scheduled declining principal, rounded to cents. The last payment clears rounding differences. No origination fee, insurance, tax or currency conversion is included. If your income is in another currency, a stronger dollar would increase your local cost.'],
  ['Payment order', 'The attached schedule sets the installment dates. A date missing in a short month falls on its last day. Dates use India time, including weekends. Payments settle the oldest installment first, including its interest, principal and any disclosed return charge. An early full settlement waives unearned future interest.'],
  ['Shortfall', 'If the preview balance is too low, you can increase it by the amount missing and record the oldest installment. The adjustment stays within the loan preview.'],
  ['Optional automatic payments', 'If authorized, the preview attempts to record a full installment at 10 am India time on each due date using the preview balance. You can turn it off before collection. Otherwise record the installment through Loans by the end of the due date. This permission does not apply to your savings account.'],
  ['Missed payments', 'A failed scheduled collection for insufficient funds records one return and adds $5 to that installment only. A low balance by itself incurs no charge. Manual payments never trigger a return fee. Unpaid amounts become overdue the following day. Charges earn no interest. Check Loans for arrears and contact Support for hardship or a disputed entry.'],
  ['Signing and settlement', 'Review the schedule and confirm with a separate email code. The image and code record your acceptance in this portal only. The preview balance updates 12 minutes after confirmation and may be held for account checks. Contact Support if still pending after 24 hours. The schedule begins once the preview balance updates.'],
  ['Cancellation and early repayment', 'You may cancel before the credit posts. For 14 calendar days after posting you may return the full principal without interest or penalty. Afterwards a payoff includes the outstanding principal, earned interest through the payoff date and any existing return charges. There is no prepayment fee.'],
  ['Cross-border protections', 'The cost disclosures, affordability review, reasoned decision and complaint process apply together. Mandatory protections of the relevant borrower and lender jurisdictions take priority. USD denomination alone does not choose a governing law. Any real cross-border loan would need a named licensed lender, permissible borrower, purpose and route, country-specific disclosures, and applicable foreign exchange approvals before execution.'],
  ['India and foreign exchange', 'For an Indian resident, lawful funding would require a permitted lending route under FEMA, lender authorization, any required authorized dealer review and applicable RBI safeguards. The external commercial borrowing route excludes individuals. Business entities need separate eligibility, end use, maturity, registration and reporting checks. The portal grants no foreign exchange approval.'],
  ['International consumer protections', 'The repayment schedule, finance charge, total of payments, advance notice of costs, opportunity to dispute a decision and hardship review draw on US, UK and EU consumer protections. These terms do not waive mandatory local rights. Credit for business purposes and residential property may have different rules. No foreign law is chosen by the use of USD.'],
  ['Records and complaints', 'You may download the accepted record and schedule. For corrections, dispute resolution, accessible copies or hardship, use Dashboard → Support and quote the loan reference. You keep any applicable statutory complaint, cancellation and judicial remedies. Changes to signed pricing require a fresh offer and consent.'],
];
const documentsFor = (product, fields) => [
  ...common, ...product.documents.filter(([key]) => key !== 'gstReturns' || fields.gst === 'Registered'),
  ...(fields.work === 'Self-employed' && product.key !== 'business' ? [['returns','Two years of returns and financial statements']] : []),
];

function check(ok, message, status = 422) {
  if (!ok) throw Object.assign(new Error(message), { loanStatus: status });
}
function cents(value, zero = false) {
  check(typeof value === 'string' && /^(0|[1-9]\d{0,8})(\.\d{1,2})?$/.test(value), 'Use a USD amount with at most two decimal places.');
  const [whole, part = ''] = value.split('.');
  const result = Number(whole) * 100 + Number(part.padEnd(2, '0'));
  check(zero || result > 0, 'Enter a positive amount.');
  return result;
}
function clean(v, label) {
  check(typeof v === 'string' && v.trim().length >= 2 && v.length <= 140 &&
    !/[<>\x00-\x1f]/.test(v) && !/\d(?:[\s-]*\d){11}/.test(v), 'Check ' + label + '. Do not include identity numbers.');
  return v.trim();
}
function application(input) {
  check(input && input.accepted === version, 'Read and accept the current application terms.');
  const product = products.find(p => p.key === input.product);
  check(product, 'Choose a loan product.');
  const amount = cents(input.amount);
  const months = Number(input.months);
  check(amount >= 100000 && amount <= 500000000 && Number.isInteger(months) && months >= 12 &&
    months <= product.maxMonths, 'Check the loan amount and term.');
  const fields = { purpose: clean(input.purpose, 'purpose'), work: input.work,
    employer: clean(input.employer, 'income source'), income: cents(input.income), commitments: cents(input.commitments, true),
    residence: clean(input.residence, 'residence country'), incomeCurrency: input.incomeCurrency };
  check(['Salaried','Self-employed','Other income'].includes(fields.work) &&
    /^[A-Z]{3}$/.test(fields.incomeCurrency || ''), 'Check employment and income currency.');
  for (const [name, label, type] of product.fields) {
    if (type === 'years') {
      check(/^\d{1,3}$/.test(input[name]) && Number(input[name]) <= 150, 'Check trading history.');
      fields[name] = Number(input[name]);
    } else fields[name] = name === 'weight' ? cents(input[name]) / 100 : type ? cents(input[name], type === 'zero') : clean(input[name], label);
  }
  if (product.key === 'business') check(['Registered','Not registered'].includes(fields.gst), 'Check GST status.');
  if (fields.cost) check(amount + (fields.deposit || 0) <= fields.cost, 'The request exceeds the unfunded cost.');
  return { product, amount, months, fields, documents: documentsFor(product, fields) };
}
module.exports = { products, common, clauses, version, application, check, clean, cents };
