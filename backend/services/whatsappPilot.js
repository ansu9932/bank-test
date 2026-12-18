'use strict';

// Optional, time-limited test pairing. The fixture lives on the API's read-only
// mount, outside the relay and its state. No change to registered SMS/identity.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const file = path.join(__dirname, '../.channel-test.json');
const tag = (...fields) => crypto.createHmac('sha256', process.env.JWT_SECRET)
  .update(JSON.stringify(['whatsapp-test-v1', ...fields])).digest('hex');
const binding = (user, sender) => tag('contact', user.id, user.email, user.phone, sender);

function issue(user, phone, number, expires) {
  if (!Number.isSafeInteger(expires) || expires <= Date.now() || expires > Date.now() + 86400000 ||
      !/^[1-9]\d{6,14}$/.test(phone) || !/^[1-9]\d{6,14}$/.test(number) || phone === number) {
    throw Error('Invalid test pairing');
  }
  const sender = tag('sender', phone, number, expires);
  return { id: user.id, expires, sender, binding: binding(user, sender) };
}
function load() {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 1024 || (stat.mode & 0o077) || stat.uid !== process.getuid()) return;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch { return; }
}
function pairing(phone, number, now, fixture = load()) {
  if (!fixture || !Number.isSafeInteger(fixture.expires) || fixture.expires <= now ||
      fixture.expires > now + 86400000 || !/^[1-9]\d{6,14}$/.test(number) ||
      fixture.sender !== tag('sender', phone, number, fixture.expires)) return null;
  return { id: fixture.id, matches: user => !!user && binding(user, fixture.sender) === fixture.binding };
}

module.exports = { pairing, issue };
