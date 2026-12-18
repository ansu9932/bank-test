const { createHash, createPublicKey, verify } = require('node:crypto');
const fs = require('node:fs/promises');
const { Op } = require('sequelize');
const AdminDevice = require('../models/AdminDevice');
const { forbidden } = require('../utils/apiResponse');

// The distinct signing context prevents a normal biometric action from
// authorizing deletion. The iPhone emits it only after a fresh PIN and Face ID.
const isUserDeletion = (req) => req.method === 'DELETE' &&
  /^\/api\/admin\/users\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(req.originalUrl);
const digest = data => createHash('sha256').update(data).digest('hex');
function publicKey(value) {
  if (typeof value !== 'string' || value.length !== 124) throw Error('Bad key');
  const key = createPublicKey({ key: Buffer.from(value, 'base64'), format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails.namedCurve !== 'prime256v1' ||
      key.export({ type: 'spki', format: 'der' }).toString('base64') !== value) throw Error('Bad key');
  return key;
}

// Registration only creates a pending record. The reference commits to BOTH
// keys and must be matched independently on the physical phone by an approver.
function enrollment({ deviceId, loginKey, actionKey }) {
  const platform = deviceId.slice(0, 4);
  if (!/^(ios|and)-$/i.test(platform) && !loginKey && !actionKey) return {};
  if (platform !== 'ios-' && platform !== 'and-') return null;
  try {
    publicKey(loginKey);
    publicKey(actionKey);
    if (loginKey === actionKey || deviceId !== platform + digest(loginKey + actionKey)) return null;
    return { phone_login_key: loginKey, phone_action_key: actionKey, label: platform === 'and-' ? 'Alister Admin on Android' : 'Alister Admin on iPhone' };
  } catch { return null; }
}

async function verifyPhoneRequest(req, device, token) {
  const login = token === null;
  const deletion = isUserDeletion(req);
  if (deletion && (login || !device.device_id?.startsWith('ios-'))) return false;
  const stamp = req.headers['x-admin-time'];
  const signature = req.headers['x-admin-signature'];
  if (!/^\d{13}$/.test(stamp) || Math.abs(Date.now() - Number(stamp)) > 90000 ||
      !signature || signature.length > 104 || !device.phone_admin_id) return false;

  let bodyHash;
  if (req.is('multipart/form-data') && req.originalUrl === '/api/admin/email-attachments') {
    bodyHash = req.headers['x-admin-files'];
    if (!/^[a-f0-9]{64}$/.test(bodyHash)) return false;
    req.adminFilesHash = bodyHash;
  } else {
    if (!req.rawBody && (req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0)) return false;
    bodyHash = digest(req.rawBody || '');
  }
  const context = deletion ? 'alister-admin-delete-user-v1' : 'alister-admin-v1';
  const message = [context, stamp, req.method, req.originalUrl, digest(token || ''), bodyHash].join('\n');
  try {
    const key = publicKey(login ? device.phone_login_key : device.phone_action_key);
    if (!verify('sha256', Buffer.from(message), key, Buffer.from(signature, 'base64'))) return false;
  } catch { return false; }

  // A conditional write serializes identical requests across all PM2 workers.
  const [count] = await AdminDevice.update({ phone_clock: Number(stamp) }, { where: {
    id: device.id, status: 'approved', phone_admin_id: device.phone_admin_id,
    phone_clock: { [Op.lt]: Number(stamp) },
  } });
  return count === 1;
}

// Multipart boundaries are random. Sign the ordered list of file hashes instead.
async function verifyAttachments(req, res, next) {
  if (!req.adminFilesHash) return next();
  try {
    const hashes = [];
    for (const file of req.files || []) hashes.push(digest(await fs.readFile(file.path)));
    if (hashes.length && digest(hashes.join('\n')) === req.adminFilesHash) return next();
  } catch { /* Reject and discard incomplete files. */ }
  await Promise.allSettled((req.files || []).map(file => fs.unlink(file.path)));
  return forbidden(res, 'Attachments changed. Select the files again.');
}
module.exports = { enrollment, verifyPhoneRequest, verifyAttachments, isUserDeletion };
