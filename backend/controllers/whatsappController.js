'use strict';
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { createAuditLog } = require('../middleware/auditLogger');
const { success, error } = require('../utils/apiResponse');

const isNumber = value => typeof value === 'string' && /^[1-9]\d{6,14}$/.test(value);
function requestChannel(payload) {
  const socketPath = process.env.CHANNEL_SOCKET || path.join(__dirname, '../.channel/channel.sock');
  return new Promise((resolve, reject) => {
    const request = http.request({
      socketPath, method: 'POST', path: '/', agent: false,
      signal: AbortSignal.timeout(payload.action === 'public' ? 1500 : 20000),
      headers: { 'Content-Type': 'application/json' },
    }, async response => {
      try {
        if (response.statusCode !== 200) throw Error('Channel unavailable');
        const chunks = [];
        let bytes = 0;
        for await (const chunk of response) {
          bytes += chunk.length;
          if (bytes > 320000) throw Error('Invalid response');
          chunks.push(chunk);
        }
        resolve(JSON.parse(Buffer.concat(chunks)));
      } catch (err) { response.destroy(); reject(err); }
    });
    request.on('error', reject);
    request.end(JSON.stringify(payload));
  });
}

// Never expose the relay, test invitation, contact name, session config or QR on the public route.
let inFlight;
exports.publicLink = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  let number = null;
  try {
    inFlight ||= requestChannel({ action: 'public' }).finally(() => { inFlight = null; });
    const current = await inFlight;
    if (isNumber(current.number)) number = current.number;
  } catch { /* A disconnected service has no public link. */ }
  // Resolve at click time, even for a copied link or a page left open during a switch.
  if (req.query.start === '1') {
    return res.redirect(302, number ? 'https://wa.me/' + number + '?text=Hi%20Alister' : 'https://alisterbank.online/contact');
  }
  return success(res, { number });
};

exports.adminAction = action => async (req, res) => {
  const write = req.method === 'POST';
  const audit = status => write && createAuditLog({
    adminId: req.admin.id, action: 'WHATSAPP_' + action.toUpperCase(), entityType: 'Channel',
    ipAddress: req.ip, status,
  });
  const bearer = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
  if (!bearer) return error(res, 'Sign in to manage WhatsApp.', 403);
  if (action === 'publish' && !isNumber(req.body?.number)) return error(res, 'Confirm the linked phone number.', 422);
  // Tie QR visibility to the authenticated session that initiated pairing.
  const actor = crypto.createHash('sha256').update('whatsapp:' + bearer).digest('hex');
  try {
    const result = await requestChannel({ action, actor, number: action === 'publish' ? req.body.number : undefined });
    if (result.conflict) {
      await audit('warning');
      return error(res, 'The link changed. Refresh and check the connected number.', 409);
    }
    await audit('success');
    return success(res, result);
  } catch {
    await audit('failure');
    return error(res, 'WhatsApp is temporarily unavailable. Refresh to check the connection.', 503);
  }
};
