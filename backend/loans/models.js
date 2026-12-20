'use strict';
const { DataTypes: T } = require('sequelize');
const db = require('../config/database');
const id = () => ({ type: T.UUID, defaultValue: T.UUIDV4, primaryKey: true });
const owner = { type: T.UUID, allowNull: false, references: { model: 'users', key: 'id' }, onDelete: 'RESTRICT' };
const Loan = db.define('Loan', {
  id: id(), user_id: { ...owner }, account_id: { type: T.UUID, allowNull: false },
  status: { type: T.STRING(24), allowNull: false }, product: { type: T.STRING(16), allowNull: false },
  amount: T.INTEGER, months: T.INTEGER, bps: T.INTEGER,
  // Identity and the application are encrypted separately from the servicing data.
  application: { type: T.TEXT('medium'), allowNull: false },
  record: { type: T.JSON, allowNull: false }, challenge: T.JSON, pending_mail: T.JSON,
}, { tableName: 'loan_applications', indexes: [{ fields: ['user_id','status'] }, { fields: ['status','updated_at'] }] });
const File = db.define('LoanFile', {
  id: id(), loan_id: { type: T.UUID, allowNull: false, references: { model: Loan, key: 'id' }, onDelete: 'CASCADE' },
  kind: T.STRING(24), content_type: T.STRING(40), checksum: T.STRING(64),
  encrypted: { type: T.BLOB('medium'), allowNull: false },
}, { tableName: 'loan_files', indexes: [{ unique: true, fields: ['loan_id','kind'] }] });
const Ledger = db.define('LoanLedger', {
  id: id(), user_id: { ...owner }, loan_id: T.UUID, reference: { type: T.STRING(120), unique: true, allowNull: false },
  kind: T.STRING(24), delta: T.BIGINT, balance: T.BIGINT, posted_at: T.DATE,
}, { tableName: 'loan_ledger', indexes: [{ fields: ['user_id','posted_at'] }] });
// Short-lived email challenges, application-only passes and send quotas are
// shared by the API workers. Only keyed digests are used as lookup keys.
const Access = db.define('LoanAccess', {
  id: { type: T.STRING(64), primaryKey: true },
  data: { type: T.JSON, allowNull: false },
  expires_at: { type: T.DATE, allowNull: false },
}, { tableName: 'loan_access', indexes: [{ fields: ['expires_at'] }] });
module.exports = { Loan, File, Ledger, Access };
