const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

module.exports = sequelize.define('KYCDocumentContent', {
  document_id: {
    type: DataTypes.UUID,
    primaryKey: true,
    references: { model: 'kyc_documents', key: 'id' },
    onDelete: 'CASCADE',
  },
  content: { type: DataTypes.BLOB('long'), allowNull: false },
}, {
  tableName: 'kyc_document_contents',
  timestamps: false,
});
