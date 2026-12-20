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
const { normalizeTransferMethods } = require('../utils/transferMethods');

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
      if (require('../loans/vault').enabled() &&
          await require('../loans/models').Loan.count({ where: { user_id: userId }, transaction })) {
        return { blocked: 'A loan record is attached to this customer. Resolve loan retention before deletion.' };
      }
      const accounts = await Account.findAll({
        where: { user_id: userId }, transaction, lock: transaction.LOCK.UPDATE,
      });
      const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!user || user.archived_at) return { missing: true };
      if (accounts.some((account) =>
        account.balance == null || account.available_balance == null ||
        Number(account.balance) !== 0 || Number(account.available_balance) !== 0
      )) return { blocked: 'The account balance must be zero before this user can be deleted.' };

      const accountIds = accounts.map((account) => account.id);
      const paymentWhere = accountIds.length
        ? { [Op.or]: [{ user_id: userId }, { account_id: accountIds }] } : { user_id: userId };
      const transferWhere = { [Op.or]: [
        { from_account_id: accountIds },
        { to_account_number: accounts.map((account) => account.account_number) },
      ] };
      const openStatuses = { [Op.in]: ['pending', 'processing'] };
      const pendingActivation = await ActivationPayment.count({
        where: { ...paymentWhere, confirmed_at: null }, transaction,
      });
      const openCards = await CardRequest.count({
        where: { user_id: userId, status: { [Op.ne]: 'cancelled' } }, transaction,
      });
      if (pendingActivation || openCards || (accountIds.length && (
        await Transaction.count({ where: { account_id: accountIds, status: openStatuses }, transaction }) ||
        await TransferRequest.count({ where: { ...transferWhere, status: openStatuses }, transaction })
      ))) return { blocked: 'Resolve pending payments, transfers and open card or cheque book requests before deleting this user.' };

      // Keep account IDs with financial activity or enabled deposits so a late
      // provider notification can still be reconciled against the right account.
      const archive = Boolean(await ActivationPayment.count({ where: paymentWhere, transaction }) ||
        await CardRequest.count({ where: { user_id: userId }, transaction }) ||
        accounts.some((account) => normalizeTransferMethods(account.transfer_methods).add_money) ||
        (accountIds.length && (
          await Transaction.count({ where: { account_id: accountIds }, transaction }) ||
          await TransferRequest.count({ where: transferWhere, transaction })
        )));

      const byUser = { where: { user_id: userId }, transaction };
      for (const model of [Session, QrLoginSession, SecureLink]) await model.destroy(byUser);
      const byEmail = { where: { email: user.email }, transaction };
      await OTP.destroy(byEmail);
      await ChatOTP.destroy(byEmail);

      const action = archive ? 'ADMIN_ARCHIVED_USER' : 'ADMIN_DELETED_USER';
      await AuditLog.create({
        admin_id: req.admin.id, action, entity_type: 'User', entity_id: userId,
        status: 'success', ip_address: req.ip,
      }, { transaction });
      if (archive) {
        for (const account of accounts) await account.update({ status: 'closed' }, { transaction });
        await user.update({
          account_status: 'closed', archived_at: new Date(), password_hash: null, security_pin: null,
        }, { transaction });
        return { archived: true };
      }

      const documents = await KYCDocument.findAll({ ...byUser, attributes: ['id', 'file_path'] });
      if (documents.length) {
        await KYCDocumentContent.destroy({ where: { document_id: documents.map((doc) => doc.id) }, transaction });
      }
      for (const model of [KYCDocument, Notification, Beneficiary, SupportTicket]) await model.destroy(byUser);
      await Account.destroy(byUser);
      await user.destroy({ transaction });
      return { paths: [...documents.map((doc) => doc.file_path), user.profile_picture] };
    });

    if (result.missing) return notFound(res, 'User not found.');
    if (result.blocked) return error(res, result.blocked, 409);
    if (result.archived) {
      return success(res, { archived: true }, 'User removed. Financial records were retained.');
    }
    const failures = await removeFiles(result.paths);
    if (failures.length) logger.error(`Post-deletion file cleanup for ${userId}: ${failures.join(', ')}`);
    return success(res, { filesCleaned: failures.length === 0 }, 'User deleted.');
  } catch (err) {
    logger.error(`Admin user deletion failed: ${err.name} (${err.original?.code || err.code || 'unknown'})`);
    return error(res, 'Could not delete the user. Refresh the list before retrying.');
  }
};
