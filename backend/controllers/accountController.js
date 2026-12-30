const bcrypt = require('bcryptjs');
const { Op } = require('sequelize');
const jwt = require('jsonwebtoken');
const path = require('path');
const fs = require('fs');
const { sequelize, User, Account, ActivationPayment, KYCDocument, OTP, SecureLink, Session, Notification } = require('../models');
const {
  generateCustomerID, generateAccountNumber, generateIFSC,
  generateSecureToken, getSecureLinkExpiry, hashValue, generateReferralCode, isExpired,
} = require('../utils/helpers');
const {
  sendKYCUnderReviewEmail, sendVideoKYCEmail, sendAccountApprovedEmail,
} = require('../services/emailService');
const { createAuditLog } = require('../middleware/auditLogger');
const { success, error, badRequest, notFound, created, linkError } = require('../utils/apiResponse');
const { scheduleAccountSetup } = require('../jobs/kycWorkflow');
const { parsePaymentUrl } = require('../utils/activationPayment');
const logger = require('../utils/logger');
const { openingFiles, removeOpeningFiles, saveOpeningDocuments } = require('../utils/accountOpeningDocuments');
const {
  issueRegistrationHandshake, consumeRegistrationHandshake,
} = require('../utils/registrationHandshake');

// ─── Registration Handshake (HDFC-style ephemeral onboarding nonce) ──────────
// GET /api/account/registration-handshake → mints a short-lived, single-use
// anti-CSRF registration nonce. The "Open Account" wizard fetches this the
// moment its first step mounts, reflects it into the URL, and echoes it back in
// the request headers when it submits the compiled form. Blocks replay / CSRF
// on the account-creation pipeline.
exports.registrationHandshake = async (req, res) => {
  try {
    const { token, expiresIn } = issueRegistrationHandshake(req.ip);
    return success(res, { handshakeToken: token, expiresIn }, 'Registration handshake issued.');
  } catch (err) {
    logger.error(`Registration handshake error: ${err.message}`);
    return error(res, 'Could not initialize a secure registration session.');
  }
};

// ─── Submit Account Opening Application ───────────────────────────────────────
exports.openAccount = async (req, res) => {
  const files = openingFiles(req);
  let committed = false;
  try {
    // NOTE: The previous ephemeral "registration handshake" nonce + 40-minute
    // expiry was removed. It caused users who spent longer than the window on
    // the multi-step KYC funnel (document uploads, etc.) to hit a
    // "secure registration session expired — refresh and continue" error at the
    // final step and lose their progress. Account opening no longer requires a
    // short-lived onboarding token.

    const {
      firstName, lastName, email, phone, dateOfBirth, gender,
      fatherName, motherName, maritalStatus, nationality, occupation, annualIncome,
      addressLine1, addressLine2, city, state, pincode, country,
      aadhaarNumber, panNumber, passportNumber,
      citizenshipNumber, cidNumber, nationalIdNumber, tinNumber,
      accountType,
      // Business Elite — company details (validated in validateOpenAccount)
      companyName, businessType, businessPan, gstin, cin,
      tradeLicenseNumber, udyamNumber, dateOfIncorporation,
    } = req.body;

    // ── Explicit required-field validation ─────────────────────────────────────
    // The DB columns are NOT NULL; missing values would otherwise surface as a
    // generic Sequelize 500 deep in .create(). Validate up-front and return a
    // precise 400 naming the first missing field instead. (This is the primary
    // cause of the reported mobile 500s: partially-filled payloads reaching
    // .create() before the frontend gating existed.)
    const requiredFields = {
      firstName, lastName, email, phone, dateOfBirth, gender,
      addressLine1, city, state, pincode, accountType,
    };
    const missing = Object.entries(requiredFields)
      .filter(([, v]) => v === undefined || v === null || String(v).trim() === '')
      .map(([k]) => k);
    if (missing.length > 0) {
      logger.warn(`openAccount rejected — missing required fields: ${missing.join(', ')}`);
      return badRequest(res, `Missing required fields: ${missing.join(', ')}.`);
    }

    // Normalize the identity fields the same way the client does (defensive:
    // strip Aadhaar spacing, upper-case PAN) so stored values are canonical.
    const aadhaarClean = aadhaarNumber ? String(aadhaarNumber).replace(/\D/g, '') : null;
    const panClean = panNumber ? String(panNumber).toUpperCase().replace(/[^A-Z0-9]/g, '') : null;

    // Check duplicates
    const existingEmail = await User.findOne({ where: { email } });
    if (existingEmail) return badRequest(res, 'An account with this email already exists.');

    const existingPhone = await User.findOne({ where: { phone } });
    if (existingPhone) return badRequest(res, 'An account with this phone number already exists.');

    // Generate IDs
    let customerId;
    let isUnique = false;
    while (!isUnique) {
      customerId = generateCustomerID();
      const existing = await User.findOne({ where: { customer_id: customerId } });
      if (!existing) isUnique = true;
    }

    const user = await sequelize.transaction(async (transaction) => {
      const applicant = await User.create({
        customer_id: customerId,
        first_name: firstName,
        last_name: lastName,
        email,
        phone,
        date_of_birth: dateOfBirth,
        gender,
        father_name: fatherName,
        mother_name: motherName,
        marital_status: maritalStatus || null,
        nationality: nationality || 'Indian',
        occupation,
        // annual_income is DECIMAL — coerce blanks to null so an empty string
        // doesn't trip a numeric validation error.
        annual_income: annualIncome === '' || annualIncome === undefined ? null : annualIncome,
        address_line1: addressLine1,
        address_line2: addressLine2,
        city,
        state,
        pincode,
        country: country || 'India',
        aadhaar_number: aadhaarClean,
        pan_number: panClean,
        passport_number: passportNumber || null,
        // Country-specific national IDs (only the relevant one is sent).
        citizenship_number: citizenshipNumber || null,
        cid_number: cidNumber || null,
        national_id_number: nationalIdNumber || null,
        tin_number: tinNumber || null,
        account_type: accountType || 'savings',
        // Business Elite: the account is opened in the COMPANY's name. Store the
        // company KYC details and title the account (nickname) with the company
        // name so statements/dashboard display the business, not the applicant.
        ...(accountType === 'business_elite' ? {
          company_name: companyName,
          business_type: businessType ? String(businessType).toLowerCase() : null,
          business_pan: businessPan ? String(businessPan).toUpperCase().replace(/[^A-Z0-9]/g, '') : null,
          gstin: gstin ? String(gstin).toUpperCase() : null,
          cin: cin ? String(cin).toUpperCase() : null,
          trade_license_number: tradeLicenseNumber || null,
          udyam_number: udyamNumber ? String(udyamNumber).toUpperCase() : null,
          date_of_incorporation: dateOfIncorporation || null,
          account_nickname: companyName,
        } : {}),
        kyc_status: 'under_review',
        account_status: 'pending',
        email_verified: true, // verified during OTP step
        referral_code: generateReferralCode(firstName),
        ip_address: req.ip,
        device_fingerprint: req.headers['user-agent'],
      }, { transaction });
      await saveOpeningDocuments(files, applicant.id, transaction);
      return applicant;
    });
    committed = true;

    // Send review email — fire-and-forget (NON-blocking). Awaiting SMTP here
    // would hold the request (and a DB connection) open under load, hurting
    // concurrency; a mail hiccup must never delay or fail a created account.
    sendKYCUnderReviewEmail(email, firstName, customerId)
      .catch((mailErr) => logger.error(`KYC review email failed for ${email} (non-fatal): ${mailErr.message}`));

    await createAuditLog({
      userId: user.id,
      action: 'ACCOUNT_APPLICATION_SUBMITTED',
      entityType: 'User',
      entityId: user.id,
      ipAddress: req.ip,
      status: 'success',
      description: `Account opening application by ${email}`,
    });

    return created(res, {
      customerId,
      message: 'Application submitted successfully. Documents are under review.',
    }, 'Application submitted successfully.');
  } catch (err) {
    if (err.code === 'INVALID_OPENING_DOCUMENT') return badRequest(res, err.message);
    // SQL errors can contain the uploaded bytes. Record only the error type and code.
    logger.error(`Account opening error: ${err.name} (${err.original?.code || err.code || 'unknown'})`);

    // Map known Sequelize failures to a precise 400 instead of a generic 500.
    if (err.name === 'SequelizeUniqueConstraintError') {
      const field = err.errors?.[0]?.path || 'field';
      return badRequest(res, `An account with this ${field} already exists.`);
    }
    if (err.name === 'SequelizeValidationError') {
      const detail = err.errors?.[0]?.message || 'A submitted field is invalid.';
      return badRequest(res, detail);
    }
    if (err.name === 'SequelizeDatabaseError') {
      // e.g. value too long, bad enum, datatype mismatch — actionable as 400.
      return badRequest(res, 'One or more submitted details are invalid. Please review and try again.');
    }

    // ── Database connectivity / pool-acquire timeouts ──────────────────────────
    // On shared MySQL these are the usual cause of a generic 500 here: the DB
    // refused/dropped the connection or the pool could not acquire one in time
    // (frequently "Too many connections" when PM2 cluster workers × pool.max
    // exceeds the server's max_connections). Surface a clear, RETRYABLE 503 so
    // the client can try again, and so this stops masquerading as an opaque 500.
    const connErrorNames = [
      'SequelizeConnectionError',
      'SequelizeConnectionRefusedError',
      'SequelizeConnectionAcquireTimeoutError',
      'SequelizeConnectionTimedOutError',
      'SequelizeHostNotReachableError',
      'SequelizeAccessDeniedError',
      'TimeoutError',
    ];
    if (connErrorNames.includes(err.name)) {
      logger.error(`Account opening failed due to a DB connectivity issue (${err.name}).`);
      return error(res, 'We are experiencing a brief connection delay. Please try submitting again in a moment.', 503);
    }

    return error(res, 'Failed to submit application. Please try again.');
  } finally {
    if (!committed) await removeOpeningFiles(files);
  }
};

// ─── Video KYC — Verify Link ───────────────────────────────────────────────────
exports.verifyVideoKYCLink = async (req, res) => {
  try {
    const { token } = req.params;
    const link = await SecureLink.findOne({ where: { token, purpose: 'video_kyc', used: false } });

    if (!link) return linkError(res, 'INVALID_LINK', 'This Video KYC link is invalid or has already been used. You can request a fresh one below.');
    if (isExpired(link.expires_at)) {
      await link.update({ used: true });
      return linkError(res, 'EXPIRED_LINK', 'This Video KYC link has expired. You can request a fresh one below.');
    }

    const user = await User.findByPk(link.user_id, {
      attributes: ['id', 'first_name', 'last_name', 'email', 'customer_id'],
    });

    return success(res, { valid: true, user }, 'Link is valid. Proceed with Video KYC.');
  } catch (err) {
    logger.error(`Video KYC link verify error: ${err.message}`);
    return error(res, 'Failed to verify link.');
  }
};

// ─── Submit Video KYC ─────────────────────────────────────────────────────────
exports.submitVideoKYC = async (req, res) => {
  try {
    const { token } = req.body;
    const link = await SecureLink.findOne({ where: { token, purpose: 'video_kyc', used: false } });

    if (!link) return badRequest(res, 'Invalid or expired Video KYC link.');
    if (isExpired(link.expires_at)) {
      await link.update({ used: true });
      return badRequest(res, 'Video KYC link expired.');
    }

    if (!req.file) return badRequest(res, 'Video recording is required.');

    await KYCDocument.create({
      user_id: link.user_id,
      document_type: 'video_kyc',
      file_path: req.file.path,
      file_name: req.file.originalname,
      file_size: req.file.size,
      mime_type: req.file.mimetype,
    });

    await User.update({ video_kyc_completed: true, kyc_status: 'video_kyc_pending' }, {
      where: { id: link.user_id },
    });

    await link.update({ used: true, used_at: new Date() });
    scheduleAccountSetup(link.user_id);

    await createAuditLog({
      userId: link.user_id,
      action: 'VIDEO_KYC_SUBMITTED',
      ipAddress: req.ip,
      status: 'success',
    });

    return success(res, {}, 'Video KYC submitted successfully. Check your email for the account setup link.');
  } catch (err) {
    logger.error(`Video KYC submit error: ${err.message}`);
    return error(res, 'Failed to submit Video KYC.');
  }
};

// Save the chosen photos together so a retried upload cannot advance onboarding twice.
exports.uploadKYCCapture = async (req, res) => {
  const selfie = req.files?.selfie?.[0];
  const primary = req.file || req.files?.document?.[0] || selfie;
  const files = new Set([primary, selfie].filter(Boolean));
  let stored = false;

  try {
    if (!primary) return badRequest(res, 'KYC capture image is required.');
    if ([...files].some((file) => !file.mimetype.startsWith('image/'))) {
      return badRequest(res, 'Upload your selfie and ID as images.');
    }

    const token = req.body.token;
    let link;
    let userId;
    if (token) {
      link = await SecureLink.findOne({ where: { token, purpose: 'video_kyc' } });
      if (!link) return linkError(res, 'INVALID_LINK', 'This verification link is invalid.');
      if (isExpired(link.expires_at)) return linkError(res, 'EXPIRED_LINK', 'This verification link has expired.');
      userId = link.user_id;
    } else if (req.headers.authorization?.startsWith('Bearer ')) {
      try {
        const decoded = jwt.verify(req.headers.authorization.slice(7), process.env.JWT_SECRET);
        if (decoded.type === 'user' && decoded.userId && decoded.sessionId) {
          const session = await Session.findOne({
            where: { id: decoded.sessionId, user_id: decoded.userId, is_active: true },
          });
          if (session && (!session.expires_at || !isExpired(session.expires_at))) userId = decoded.userId;
        }
      } catch (err) {
        if (!['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(err.name)) throw err;
      }
    }

    if (!userId) {
      return success(res, { stored: false, mode: 'demo' }, 'KYC capture received in demo mode.');
    }

    const outcome = await sequelize.transaction(async (transaction) => {
      const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!user) return 'invalid';
      const currentLink = link ? await SecureLink.findByPk(link.id, { transaction, lock: transaction.LOCK.UPDATE }) : null;
      if (link && (!currentLink || isExpired(currentLink.expires_at))) return 'expired';
      if (user.video_kyc_completed) {
        const document = await KYCDocument.findOne({
          where: { user_id: userId, document_type: 'video_kyc' },
          attributes: ['id', 'created_at'], order: [['created_at', 'DESC']], transaction,
        });
        return { existing: true, document };
      }
      if (currentLink?.used) return 'invalid';

      const captures = [{ file: primary, type: 'video_kyc' }];
      if (selfie && selfie !== primary) captures.push({ file: selfie, type: 'selfie' });
      const [document] = await KYCDocument.bulkCreate(captures.map(({ file, type }) => ({
        user_id: userId, document_type: type, file_path: file.path,
        file_name: file.originalname, file_size: file.size, mime_type: file.mimetype,
      })), { transaction });
      await user.update({ video_kyc_completed: true, kyc_status: 'video_kyc_pending' }, { transaction });
      if (currentLink) await currentLink.update({ used: true, used_at: new Date() }, { transaction });
      await Notification.create({
        user_id: userId, title: 'Video KYC submitted',
        message: 'Your identity verification photos were received.', type: 'kyc', priority: 'high',
      }, { transaction });
      return { document };
    });

    if (outcome === 'expired') return linkError(res, 'EXPIRED_LINK', 'This verification link has expired.');
    if (outcome === 'invalid') return linkError(res, 'INVALID_LINK', 'This verification link is invalid or used.');
    const receipt = { stored: true, reference: outcome.document?.id, submittedAt: outcome.document?.created_at };
    if (outcome.existing) return success(res, receipt, 'Verification already submitted.');

    stored = true;
    scheduleAccountSetup(userId);
    await createAuditLog({ userId, action: 'CYBER_KYC_CAPTURE_SUBMITTED', ipAddress: req.ip, status: 'success' });
    return success(res, receipt, 'KYC verification submitted successfully.');
  } catch (err) {
    logger.error(`Cyber KYC capture upload error: ${err.name}`);
    return error(res, 'Failed to process KYC capture. Please try again.');
  } finally {
    if (!stored) {
      await Promise.allSettled([...files].map((file) => fs.promises.unlink(file.path)));
    }
  }
};

// ─── Verify Setup Link ────────────────────────────────────────────────────────
exports.verifySetupLink = async (req, res) => {
  try {
    const { token } = req.params;
    const link = await SecureLink.findOne({ where: { token, purpose: 'account_setup', used: false } });

    if (!link) return linkError(res, 'INVALID_LINK', 'This setup link is invalid or has already been used. You can request a fresh one below.');
    if (isExpired(link.expires_at)) {
      await link.update({ used: true });
      return linkError(res, 'EXPIRED_LINK', 'This setup link has expired. You can request a fresh one below.');
    }

    return success(res, { valid: true }, 'Link is valid. Complete your account setup.');
  } catch (err) {
    return error(res, 'Failed to verify setup link.');
  }
};

// ─── Get Account Details ──────────────────────────────────────────────────────
exports.getAccountDetails = async (req, res) => {
  try {
    const account = await Account.findOne({
      where: { user_id: req.user.id },
    });
    if (!account) return notFound(res, 'Account not found.');

    // Apply the same rolling 24h reset used by the transfer guard so the
    // returned limit figures are never stale, then expose computed convenience
    // fields (daily_transfer_limit + remaining_limit_today) on the response.
    const now = Date.now();
    const lastReset = account.last_limit_reset ? new Date(account.last_limit_reset).getTime() : null;
    if (lastReset === null || (now - lastReset) >= 24 * 60 * 60 * 1000) {
      await account.update({ daily_transferred: 0, last_limit_reset: new Date() });
    }

    const dailyLimit = parseFloat(account.daily_transfer_limit || 0);
    const usedToday = parseFloat(account.daily_transferred || 0);
    const accountData = account.toJSON();
    accountData.remaining_limit_today = Math.max(dailyLimit - usedToday, 0);

    if (canShowActivation(req.user, account)) {
      const request = await ActivationPayment.findOne({
        where: pendingActivation(req.user.id, account.id),
        attributes: ['amount_inr', 'amount_usd', 'payment_url', 'reported_paid_at'],
      });
      if (request) {
        accountData.activation_payment = {
          amount_inr: request.amount_inr,
          amount_usd: request.amount_usd,
          reported_paid_at: request.reported_paid_at,
          payment_url: request.reported_paid_at ? null : parsePaymentUrl(request.payment_url),
        };
      }
    }

    return success(res, { account: accountData });
  } catch (err) {
    return error(res, 'Failed to fetch account details.');
  }
};

function canShowActivation(user, account) {
  return user.account_status === 'active' && user.setup_completed && user.kyc_status === 'approved'
    && account?.status === 'active' && account.currency === 'USD' && !account.activation_deposit_done
    && (!account.activation_deposit_due_at || new Date(account.activation_deposit_due_at).getTime() > Date.now());
}

function pendingActivation(userId, accountId) {
  return { user_id: userId, account_id: accountId, request_sent_at: { [Op.ne]: null }, confirmed_at: null };
}

exports.reportActivationPayment = async (req, res) => {
  try {
    const account = await Account.findOne({ where: { user_id: req.user.id } });
    if (!canShowActivation(req.user, account)) return badRequest(res, 'No pending activation payment to report.');
    const where = pendingActivation(req.user.id, account.id);
    const [changed] = await ActivationPayment.update({ reported_paid_at: new Date() }, {
      where: { ...where, reported_paid_at: null },
    });
    if (!changed) {
      const reported = await ActivationPayment.findOne({
        where: { ...where, reported_paid_at: { [Op.ne]: null } }, attributes: ['id'],
      });
      if (!reported) return badRequest(res, 'No pending activation payment to report.');
    }
    return success(res, {}, 'Payment reported. Your deposit will be credited after verification.');
  } catch (err) {
    logger.error(`Could not report activation payment: ${err.message}`);
    return error(res, 'Could not report the payment.');
  }
};

// ─── Update Profile ───────────────────────────────────────────────────────────
exports.updateProfile = async (req, res) => {
  try {
    const { accountNickname, darkMode, preferredLanguage, phone } = req.body;
    const updates = {};
    if (accountNickname !== undefined) updates.account_nickname = accountNickname;
    if (darkMode !== undefined) updates.dark_mode = darkMode;
    if (preferredLanguage) updates.preferred_language = preferredLanguage;

    await User.update(updates, { where: { id: req.user.id } });

    return success(res, {}, 'Profile updated successfully.');
  } catch (err) {
    return error(res, 'Failed to update profile.');
  }
};

// ─── Request Card / Cheque Book ───────────────────────────────────────────────
exports.requestCard = async (req, res) => {
  try {
    const { requestType, deliveryAddress } = req.body;
    const { CardRequest } = require('../models');

    const existing = await CardRequest.findOne({
      where: { user_id: req.user.id, request_type: requestType, status: ['pending', 'processing'] },
    });

    if (existing) return badRequest(res, `A ${requestType} request is already in progress.`);

    const cardReq = await CardRequest.create({
      user_id: req.user.id,
      request_type: requestType,
      delivery_address: deliveryAddress || req.user.address_line1,
    });

    await Notification.create({
      user_id: req.user.id,
      title: `${requestType === 'debit_card' ? 'Debit Card' : 'Cheque Book'} Request Placed`,
      message: `Your ${requestType.replace('_', ' ')} request has been placed and is being processed.`,
      type: 'system',
    });

    return created(res, { requestId: cardReq.id }, 'Request placed successfully.');
  } catch (err) {
    logger.error(`Card request error: ${err.message}`);
    return error(res, 'Failed to place request.');
  }
};
