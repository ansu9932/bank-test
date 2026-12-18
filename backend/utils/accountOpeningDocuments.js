const fs = require('node:fs/promises');
const path = require('node:path');
const { KYCDocument, KYCDocumentContent } = require('../models');
const logger = require('./logger');

const formats = {
  '.jpg': ['image/jpeg', (data) => data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))],
  '.png': ['image/png', (data) => data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))],
  '.webp': ['image/webp', (data) => data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP'],
  '.pdf': ['application/pdf', (data) => data.toString('ascii', 0, 5) === '%PDF-'],
  '.heic': ['image/heic', (data) => data.toString('ascii', 4, 8) === 'ftyp' &&
    /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(data.toString('ascii', 8, 12))],
};
formats['.jpeg'] = formats['.jpg'];
formats['.heif'] = formats['.heic'];

const openingFiles = (req) => Object.values(req.files || {}).flat();

async function removeOpeningFiles(files) {
  for (const file of files) {
    try {
      await fs.unlink(file.path);
    } catch (err) {
      if (err.code !== 'ENOENT') logger.warn(`Account upload cleanup failed (${err.code || err.name}).`);
    }
  }
}

async function saveOpeningDocuments(files, userId, transaction) {
  // Read and insert one file at a time to bound memory and SQL packet sizes.
  for (const file of files) {
    const data = await fs.readFile(file.path);
    const format = formats[path.extname(file.path).toLowerCase()];
    if (!format || !format[1](data)) {
      const err = new Error('Upload a valid JPG, PNG, WebP, HEIC or PDF file.');
      err.code = 'INVALID_OPENING_DOCUMENT';
      throw err;
    }
    const doc = await KYCDocument.create({
      user_id: userId,
      document_type: file.fieldname,
      file_path: file.path,
      file_name: file.originalname.slice(0, 300),
      file_size: data.length,
      mime_type: format[0],
      status: 'pending',
    }, { transaction });
    await KYCDocumentContent.create({ document_id: doc.id, content: data }, { transaction });
  }
}

module.exports = { openingFiles, removeOpeningFiles, saveOpeningDocuments };
