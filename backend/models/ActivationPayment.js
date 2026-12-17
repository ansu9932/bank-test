const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

module.exports = sequelize.define('ActivationPayment', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  account_id: { type: DataTypes.UUID, allowNull: false, unique: true },
  user_id: { type: DataTypes.UUID, allowNull: false },
  requested_by: { type: DataTypes.UUID, allowNull: false },
  payment_url: { type: DataTypes.TEXT, allowNull: false },
  amount_inr: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
  amount_usd: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
  inr_per_usd: { type: DataTypes.DECIMAL(15, 6), allowNull: false },
  rate_at: { type: DataTypes.DATE, allowNull: false },
  request_sent_at: { type: DataTypes.DATE },
  reported_paid_at: { type: DataTypes.DATE },
  receipt_sent_at: { type: DataTypes.DATE },
  mail_claimed_at: { type: DataTypes.DATE },
  confirmed_at: { type: DataTypes.DATE },
  confirmed_by: { type: DataTypes.UUID },
  reference_number: { type: DataTypes.STRING(30) },
}, { tableName: 'activation_payments' });
