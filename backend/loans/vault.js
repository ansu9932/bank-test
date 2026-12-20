'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const multer = require('multer');
const { check } = require('./policy');

// Read the private, owner-only mount. Publication scope can change without
// restarting workers or exposing the encryption key in browser settings.
function config() {
  if (process.env.NODE_ENV === 'test') return { key: process.env.LOAN_LEDGER_KEY, scope: process.env.LOAN_LEDGER_SCOPE || 'all' };
  try {
    const file = path.join(__dirname, '../.loan-ledger.json');
    const stat = fs.lstatSync(file);
    if (stat.isFile() && stat.size < 512 && !(stat.mode & 0o077) && stat.uid === process.getuid()) {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
  } catch { /* missing configuration disables servicing */ }
  return {};
}
const enabled = () => /^[a-f0-9]{64}$/i.test(config().key || '');
const permitted = user => {
  const { scope } = config();
  return enabled() && (scope === 'all' || (user?.customer_id && digest(user.customer_id) === scope));
};
const key = () => {
  const value = config().key;
  check(/^[a-f0-9]{64}$/i.test(value || ''), 'Loan servicing is unavailable.', 503);
  return Buffer.from(value, 'hex');
};
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const tag = (...values) => crypto.createHmac('sha256', key()).update(JSON.stringify(values)).digest('hex');
function seal(data, context) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(context));
  const bytes = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), bytes]);
}
function open(bytes, context) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), bytes.subarray(0,12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(bytes.subarray(12,28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
}
const decryptApplication = row => JSON.parse(open(Buffer.from(row.application, 'base64'), row.id).toString());
const upload = multer({ storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 5, fields: 2, fieldSize: 8192, parts: 8, fieldNameSize: 32 },
}).any();
function receive(req, res, next) {
  upload(req, res, err => {
    if (err) return res.status(422).json({ success: false, message: 'Upload up to five files, each 3 MB or less.' });
    next();
  });
}
async function prepare(files = [], required) {
  check(required.length === files.length, 'Attach each required document exactly once.');
  const result = [];
  for (const [kind, label] of required) {
    const file = files.find(f => f.fieldname === kind);
    check(file?.size > 0, 'Attach ' + label + '.');
    let bytes = file.buffer, content_type = file.mimetype;
    if (content_type === 'application/pdf' && kind !== 'signature') {
      const raw = bytes.toString('latin1');
      check(/^%PDF-1\.[0-7]|^%PDF-2\.0/.test(raw) && /%%EOF\s*$/.test(raw) &&
        !/\/(?:JavaScript|JS|EmbeddedFile|OpenAction|Launch|Encrypt|XFA|RichMedia|AA)\b/i.test(raw),
        'Use a plain, unlocked PDF or a photo.');
    } else {
      check(['image/png','image/jpeg'].includes(content_type), 'Choose a JPEG or PNG image.');
      try {
        const image = sharp(bytes, { limitInputPixels: 20e6, failOn: 'warning' });
        const meta = await image.metadata();
        check(['jpeg','png'].includes(meta.format) && meta.width >= 32 && meta.height >= 16 &&
          (!meta.pages || meta.pages === 1), 'Invalid image.');
        bytes = await image.rotate().resize({ width: kind === 'signature' ? 900 : 2200, withoutEnlargement: true })
          .flatten({ background: 'white' }).jpeg({ quality: 90 }).toBuffer();
        content_type = 'image/jpeg';
      } catch { check(false, 'Use a readable JPEG or PNG image for ' + label + '.'); }
    }
    check(bytes.length <= 3 * 1024 * 1024, 'Choose a smaller file for ' + label + '.');
    result.push({ kind, label, bytes, content_type, checksum: digest(bytes) });
  }
  return result;
}
module.exports = { enabled, permitted, seal, open, digest, decryptApplication, tag, prepare, receive };
