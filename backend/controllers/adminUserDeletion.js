const path = require('node:path');
const fs = require('node:fs/promises');
const { Op } = require('sequelize');
const {
  sequelize, User, Account, ActivationPayment, AuditLog, Beneficiary, CardRequest,
  ChatOTP, KYCDocument, KYCDocumentContent, Notification, OTP, QrLoginSession,
  SecureLink, Session, SupportTicket, Transaction, TransferRequest,
} = require('../models');
const { success, error, forbidden, notFound } = require('../utils/apiResponse');
const logger = require('../utils/logger');

const uploads = path.resolve(__dirname, '..', 'uploads');
const privateDirectories = new Set(['documents', 'selfies', 'kyc-videos', 'profiles']);

function privateFile(storedPath) {
  const match = /(?:^|\/)uploads\/([^/]+)\/([a-zA-Z0-9_.-]+)$/.exec(
    String(storedPath || '').replace(/\\/g, '/')
  );
  if (!match || !privateDirectories.has(match[1]) || ['.', '..'].includes(match[2])) return null;
  return path.join(uploads, match[1], match[2]);
}

async function removeFiles(paths) {
  const files = [...new Set(paths.map(privateFile).filter(Boolean))];
  const failures = [];
  for (const file of files) {
    try {
      const link = `%/uploads/${path.basename(path.dirname(file))}/${path.basename(file)}`;
      if (await KYCDocument.count({ where: { file_path: { [Op.like]: link } } })) continue;
      await fs.unlink(file);
    } catch (err) {
      if (err.code !== 'ENOENT') {
        failures.push(err.code || err.name);
      }
    }
  }
  return failures;
}

exports.deleteUser = async (req, res) => {
  if (!req.userDeletionVerified) {
    return forbidden(res, 'Delete users from the updated iPhone app using your PIN and Face ID.');
  }
  const userId = req.params.id;
  try {
    const result = await sequelize.transaction(async (transaction) => {
      const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!user) return { missing: true };
      if (user.account_status !== 'pending') return { blocked: true };

      const accounts = await Account.findAll({
        where: { user_id: userId }, transaction, lock: transaction.LOCK.UPDATE,
      });
      const accountIds = accounts.map((account) => account.id);
      if (accounts.some((account) => Number(account.balance) !== 0 || Number(account.available_balance) !== 0)) {
        return { blocked: true };
      }

      // Keep records involved in payments, card issuance or transfers intact.
      const paymentWhere = accountIds.length
        ? { [Op.or]: [{ user_id: userId }, { account_id: accountIds }] } : { user_id: userId };
      if (await ActivationPayment.count({ where: paymentWhere, transaction }) ||
          await CardRequest.count({ where: { user_id: userId }, transaction })) return { blocked: true };
      if (accountIds.length && (
        await Transaction.count({ where: { account_id: accountIds }, transaction }) ||
        await TransferRequest.count({ where: { [Op.or]: [
          { from_account_id: accountIds },
          { to_account_number: accounts.map((account) => account.account_number) },
        ] }, transaction })
      )) return { blocked: true };

      const byUser = { where: { user_id: userId }, transaction };
      const documents = await KYCDocument.findAll({ ...byUser, attributes: ['id', 'file_path'] });
      if (documents.length) {
        await KYCDocumentContent.destroy({ where: { document_id: documents.map((doc) => doc.id) }, transaction });
      }
      for (const model of [KYCDocument, Session, QrLoginSession, SecureLink, Notification, Beneficiary, SupportTicket]) {
        await model.destroy(byUser);
      }
      const byEmail = { where: { email: user.email }, transaction };
      await OTP.destroy(byEmail);
      await ChatOTP.destroy(byEmail);
      await Account.destroy(byUser);
      await user.destroy({ transaction });

      // Keep a deletion audit event without copying applicant data into it.
      await AuditLog.create({
        admin_id: req.admin.id, action: 'ADMIN_DELETED_PENDING_USER',
        entity_type: 'User', entity_id: userId, status: 'success', ip_address: req.ip,
      }, { transaction });
      return { paths: [...documents.map((doc) => doc.file_path), user.profile_picture] };
    });

    if (result.missing) return notFound(res, 'User not found.');
    if (result.blocked) return error(res, 'Only pending users without payments, transfers, issued cards or a balance can be deleted here.', 409);
    const failures = await removeFiles(result.paths);
    if (failures.length) logger.error(`Post-deletion file cleanup for ${userId}: ${failures.join(', ')}`);
    return success(res, { filesCleaned: failures.length === 0 }, 'User deleted.');
  } catch (err) {
    logger.error(`Admin user deletion failed: ${err.name} (${err.original?.code || err.code || 'unknown'})`);
    return error(res, 'Could not delete the user. Refresh the list before retrying.');
  }
};
