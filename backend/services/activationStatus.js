const { Op } = require('sequelize');
const { sequelize, Account, User, Notification } = require('../models');

const ACTIVATION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const overdue = (now) => ({
  status: 'active',
  activation_deposit_done: false,
  activation_deposit_due_at: { [Op.lte]: now },
});

async function freezeExpiredActivation(userId, now = new Date()) {
  return sequelize.transaction(async (transaction) => {
    // Conditional update serializes expiry against confirmation and manual unlock.
    const [changed] = await Account.update(
      { status: 'frozen' },
      { where: { user_id: userId, ...overdue(now) }, transaction }
    );
    if (!changed) return false;

    await User.update(
      { account_status: 'frozen' },
      { where: { id: userId, account_status: 'active' }, transaction }
    );
    await Notification.create({
      user_id: userId,
      title: 'Account frozen',
      message: 'The seven-day activation deposit deadline passed. Contact support to request an unlock.',
      type: 'security',
      priority: 'urgent',
    }, { transaction });
    return true;
  });
}

async function freezeExpiredActivations() {
  const now = new Date();
  const accounts = await Account.findAll({
    where: overdue(now),
    attributes: ['user_id'],
    limit: 100,
  });
  for (const account of accounts) await freezeExpiredActivation(account.user_id, now);
}

async function enforceActivationDeadline(user) {
  if (user.account_status !== 'active') return;
  const account = await Account.findOne({
    where: { user_id: user.id, ...overdue(new Date()) },
    attributes: ['id'],
  });
  if (!account) return;
  await freezeExpiredActivation(user.id);
  const updated = await User.findByPk(user.id, { attributes: ['account_status'] });
  if (updated) user.account_status = updated.account_status;
}

module.exports = { ACTIVATION_WINDOW_MS, freezeExpiredActivations, enforceActivationDeadline };
