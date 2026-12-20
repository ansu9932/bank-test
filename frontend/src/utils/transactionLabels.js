export function isExampleActivationDeposit(transaction) {
  return transaction.transfer_mode === 'SYSTEM'
    && transaction.description === 'Activation deposit (Credit Card) — sandbox simulation'
    && transaction.from_account_name === 'Activation Deposit (Simulated)';
}

export const exampleActivationDepositLabel = 'Example activation deposit (credit card)';
