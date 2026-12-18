const { sequelize, Account } = require('../models');
const { normalizeTransferMethods } = require('../utils/transferMethods');

// The customer can receive a checkout only after its pending ledger entry is
// registered under the same account lock used for deletion and closure.
function withOpenDepositAccount(accountId, record) {
  return sequelize.transaction(async (transaction) => {
    const account = await Account.findByPk(accountId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!account || account.status === 'closed' || !normalizeTransferMethods(account.transfer_methods).add_money) {
      return null;
    }
    return record(transaction);
  });
}

module.exports = { withOpenDepositAccount };
