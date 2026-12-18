const cron = require('node-cron');
const { Op } = require('sequelize');
const { sequelize, User, SecureLink, Account } = require('../models');
const { generateSecureToken, getOnboardingLinkExpiry, generateAccountNumber, generateIFSC, minimumBalanceForType } = require('../utils/helpers');
const { sendVideoKYCEmail, sendAccountApprovedEmail } = require('../services/emailService');
const { freezeExpiredActivations } = require('../services/activationStatus');
const logger = require('../utils/logger');

const STEP_DELAY_MS = 2 * 60 * 1000;

async function sendAccountSetupLink(userId, { resend = false } = {}) {
  return sequelize.transaction(async (transaction) => {
    // Lock the existing account before the user, matching account setup and expiry.
    let account = await Account.findOne({ where: { user_id: userId }, transaction, lock: transaction.LOCK.UPDATE });
    const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!user || user.setup_completed || ['closed', 'frozen'].includes(user.account_status)) return false;

    if (user.kyc_status === 'video_kyc_pending' && user.video_kyc_completed && !resend) {
      await user.update({ kyc_status: 'approved' }, { transaction });
    }
    if (user.kyc_status !== 'approved') return false;

    const where = { user_id: userId, purpose: 'account_setup' };
    if (!resend && await SecureLink.findOne({ where, transaction })) return false;

    if (!account) {
      account = await Account.create({
        user_id: userId,
        account_number: generateAccountNumber(),
        ifsc_code: generateIFSC('000001'),
        swift_code: process.env.BANK_SWIFT || 'ALSTINBB',
        account_type: user.account_type,
        currency: 'USD',
        minimum_balance: minimumBalanceForType(user.account_type),
      }, { transaction });
    }
    if (account.status !== 'active') return false;

    const token = generateSecureToken();
    if (resend) {
      await SecureLink.update({ used: true, used_at: new Date() }, {
        where: { ...where, used: false }, transaction,
      });
    }
    await SecureLink.create({ ...where, token, expires_at: getOnboardingLinkExpiry() }, { transaction });
    const url = `${process.env.FRONTEND_URL}/account-setup?token=${token}`;
    const mail = await sendAccountApprovedEmail(user.email, user.first_name, url, account.account_number);
    if (!mail.success) throw new Error('Account setup email could not be sent');
    return true;
  });
}

function scheduleAccountSetup(userId) {
  if (!userId) return;
  const timer = setTimeout(() => {
    sendAccountSetupLink(userId).catch((err) => logger.error(`Account setup failed (${userId}): ${err.message}`));
  }, 0);
  timer.unref?.();
}

const runKYCWorkflow = () => {
  // Step 1: Auto-send Video KYC after 2 minutes of under_review.
  cron.schedule('* * * * *', async () => {
    try {
      const twoMinutesAgo = new Date(Date.now() - STEP_DELAY_MS);
      const users = await User.findAll({
        where: {
          archived_at: null,
          kyc_status: 'under_review',
          updated_at: { [Op.lte]: twoMinutesAgo },
          video_kyc_completed: false,
        },
        limit: 10,
      });

      for (const user of users) {
        const existingLink = await SecureLink.findOne({
          where: {
            user_id: user.id,
            purpose: 'video_kyc',
            used: false,
            expires_at: { [Op.gt]: new Date() },
          },
        });

        if (!existingLink) {
          const token = generateSecureToken();
          const expiresAt = getOnboardingLinkExpiry(); // 24h
          await SecureLink.create({
            user_id: user.id, token, purpose: 'video_kyc', expires_at: expiresAt,
          });
          const kycLink = `${process.env.FRONTEND_URL}/video-kyc?token=${token}`;
          await sendVideoKYCEmail(user.email, user.first_name, kycLink);
          await user.update({ kyc_status: 'video_kyc_pending' });
          logger.info(`Video KYC link sent to ${user.email}`);
        }
      }
    } catch (err) {
      logger.error(`KYC Workflow Step 1 error: ${err.message}`);
    }
  });

  // Recover missed timers and move users waiting in the previous onboarding flow to setup.
  cron.schedule('* * * * *', async () => {
    try {
      const before = new Date(Date.now() - STEP_DELAY_MS);
      const users = await User.findAll({
        where: {
          setup_completed: false,
          account_status: { [Op.in]: ['active', 'pending'] },
          [Op.or]: [
            { kyc_status: 'approved' },
            { kyc_status: 'video_kyc_pending', video_kyc_completed: true },
          ],
          updated_at: { [Op.lte]: before },
          '$setupLinks.id$': null,
        },
        include: [{ model: SecureLink, as: 'setupLinks', where: { purpose: 'account_setup' }, required: false, attributes: [] }],
        attributes: ['id'],
        subQuery: false,
        order: [['updated_at', 'ASC']],
        limit: 20,
      });
      for (const user of users) {
        try {
          await sendAccountSetupLink(user.id);
        } catch (err) {
          logger.error(`Account setup failed (${user.id}): ${err.message}`);
        }
      }
    } catch (err) {
      logger.error(`Account setup recovery failed: ${err.message}`);
    }
  });

  cron.schedule('* * * * *', () => {
    return freezeExpiredActivations().catch((err) => logger.error(`Activation deadline check failed: ${err.message}`));
  });

  // Clean up expired OTPs and secure links every hour.
  cron.schedule('0 * * * *', async () => {
    try {
      const { OTP } = require('../models');
      await OTP.update({ used: true }, { where: { expires_at: { [Op.lt]: new Date() }, used: false } });
      await SecureLink.update({ used: true }, { where: { expires_at: { [Op.lt]: new Date() }, used: false } });
      logger.info('Expired OTPs and secure links cleaned up.');
    } catch (err) {
      logger.error(`Cleanup job error: ${err.message}`);
    }
  });

  // Daily limit reset at midnight.
  cron.schedule('0 0 * * *', async () => {
    try {
      await Account.update({ daily_transferred: 0, last_limit_reset: new Date() }, { where: {} });
      logger.info('Daily transfer limits reset.');
    } catch (err) {
      logger.error(`Daily limit reset error: ${err.message}`);
    }
  });

  logger.info('KYC workflow cron jobs initialized.');
};

module.exports = { runKYCWorkflow, sendAccountSetupLink, scheduleAccountSetup };
