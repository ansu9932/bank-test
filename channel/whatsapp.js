'use strict';

const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { normalize, startWords, stopWords, reply } = require('./menu');
const { privateChats } = require('./banking');

const maxAge = 5 * 60_000;
const hmac = (key, value, algorithm = 'sha256') => crypto.createHmac(algorithm, key).update(value).digest('hex');

function verifySignature(headers, raw, secret) {
  const signature = headers['x-webhook-hmac'];
  if (headers['x-webhook-hmac-algorithm'] !== 'sha512' || !/^[a-f0-9]{128}$/i.test(signature)) return false;
  return crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(hmac(secret, raw, 'sha512'), 'hex'));
}

// A linked-device identifier (@lid) must never be interpreted as a phone number.
function numberOf(me) {
  const jid = me?.jid?.match(/^([1-9]\d{6,14})(?::\d+)?@s\.whatsapp\.net$/)?.[1];
  const phone = me?.id?.match(/^([1-9]\d{6,14})@c\.us$/)?.[1];
  return jid && phone && jid !== phone ? null : jid || phone || null;
}

function createClient(key, request = fetch) {
  return async (path, method = 'GET', data) => {
    const png = path === '/default/auth/qr';
    const result = await request('http://127.0.0.1:3000/api' + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(5500),
      headers: { 'X-Api-Key': key, Accept: png ? 'image/png' : 'application/json', 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    if (result.status === 404 && path === '/sessions/default' && method === 'GET') return null;
    if (!result.ok) throw Error('Channel request failed');
    if (png) {
      const bytes = Buffer.from(await result.arrayBuffer());
      if (bytes.length > 200000 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw Error('Invalid QR');
      return 'data:image/png;base64,' + bytes.toString('base64');
    }
    if (method === 'GET') return result.json();
    await result.body?.cancel();
  };
}

function createChannel({ call, secret, database, bank, clock = Date.now }) {
  if (typeof secret !== 'string' || secret.length < 32) throw Error('Webhook key required');
  const db = new DatabaseSync(database);
  db.exec(`
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS preferences (name TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS conversations (sender TEXT PRIMARY KEY, language TEXT, expires INTEGER);
    CREATE TABLE IF NOT EXISTS invitations (sender TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS receipts (event TEXT PRIMARY KEY, sender TEXT, seen INTEGER);
    CREATE INDEX IF NOT EXISTS receipt_time ON receipts(seen);
    CREATE INDEX IF NOT EXISTS receipt_sender ON receipts(sender,seen);
  `);
  const set = (key, value) => db.prepare('INSERT OR REPLACE INTO preferences VALUES (?,?)').run(key, value);
  const get = key => db.prepare('SELECT value FROM preferences WHERE name=?').get(key)?.value;
  const stats = { replies: 0, failures: 0, lastSent: null };
  let pairing, changing = false, epoch = 0;
  const chats = bank && privateChats({ bank, call, clock });
  const pending = new Map();
  const atLimit = (sender, now) =>
    db.prepare('SELECT count(*) AS n FROM receipts WHERE sender=? AND seen>?').get(sender, now - 60000).n >= (chats?.active(sender) ? 30 : 15) ||
    db.prepare('SELECT count(*) AS n FROM receipts WHERE seen>?').get(now - 60000).n >= 300;
  function prune() {
    chats?.prune();
    db.prepare('DELETE FROM receipts WHERE seen < ?').run(clock() - maxAge * 2);
    db.prepare('DELETE FROM conversations WHERE expires < ?').run(clock());
  }
  prune();
  const cleanup = setInterval(prune, 60_000);
  cleanup.unref();
  function forgetChats() {
    epoch++;
    chats?.clear();
    db.exec('DELETE FROM conversations; DELETE FROM invitations;');
  }
  function reset() {
    forgetChats();
    pairing = null;
    Object.assign(stats, { replies: 0, failures: 0, lastSent: null });
    db.exec('DELETE FROM preferences;');
  }
  function invitation(link) {
    return 'Hi ' + hmac(secret, 'invitation:' + link + ':' + get('identity')).slice(0, 16);
  }
  const status = async (actor, wantQR = false) => {
    const session = await call('/sessions/default');
    if (!session) {
      if (get('identity')) reset();
      return { state: 'OFFLINE' };
    }
    const state = session.status;
    const link = session.config?.metadata?.link;
    if (!link || link !== get('link')) return { state: 'UNMANAGED' };
    if (state === 'WORKING') {
      const number = numberOf(session.me) || numberOf(await call('/sessions/default/me'));
      if (!number) return { state: 'IDENTIFYING' };
      const identity = hmac(secret, link + ':' + number);
      if (get('identity') !== identity && link === get('link')) {
        forgetChats();
        set('published', '');
        set('identity', identity);
      }
      const published = get('published') === identity;
      return { state, number, published, ...(!published && actor ? { invitation: invitation(link) } : {}) };
    }
    if (state === 'SCAN_QR_CODE' && get('identity')) {
      forgetChats();
      set('identity', '');
      set('published', '');
    }
    const view = { state };
    if (wantQR && actor && pairing?.actor === actor && pairing.expires > clock() && state === 'SCAN_QR_CODE') {
      view.qr = await call('/default/auth/qr');
      view.expires = pairing.expires;
    }
    return view;
  };

  async function change(action, actor, confirmNumber) {
    if (changing || !actor) return { conflict: true };
    changing = true;
    try {
      const current = await status(actor);
      if (action === 'unlink') {
        reset(); // Fail closed even if WAHA goes offline during logout.
        if (current.state !== 'OFFLINE') await call('/sessions/default', 'DELETE');
      } else if (action === 'pair') {
        if (!['OFFLINE', 'STOPPED', 'FAILED', 'STARTING', 'SCAN_QR_CODE'].includes(current.state)) return { conflict: true };
        if (current.state === 'OFFLINE') {
          reset();
          const link = crypto.randomBytes(20).toString('hex');
          set('link', link);
          await call('/sessions', 'POST', {
            name: 'default', start: true,
            config: {
              metadata: { link }, debug: false,
              ignore: { status: true, groups: true, channels: true, broadcast: true },
              gows: { storage: { messages: false, groups: false, chats: false, labels: false, contacts: false, messageSecrets: false } },
              webhooks: [{
                url: 'http://127.0.0.1:3091/message', events: ['message'], hmac: { key: secret },
                retries: { attempts: 2, delaySeconds: 2, policy: 'constant' },
              }],
            },
          });
        } else if (current.state === 'STOPPED' || current.state === 'FAILED') {
          forgetChats();
          set('published', '');
          await call('/sessions/default/' + (current.state === 'STOPPED' ? 'start' : 'restart'), 'POST', {});
        }
        pairing = { actor, expires: clock() + 120_000 };
      } else if (action === 'publish' || action === 'hide') {
        if (action === 'publish' && (current.state !== 'WORKING' || current.number !== confirmNumber)) return { conflict: true };
        forgetChats();
        set('published', action === 'publish' ? hmac(secret, get('link') + ':' + current.number) : '');
      } else return { conflict: true };
      return await status(actor, action === 'pair');
    } finally { changing = false; }
  }

  async function connected({ number, revision, sender, published }) {
    if (changing || revision !== epoch || !!get('published') !== published) return false;
    const live = await status(null);
    return !changing && epoch === revision && live.state === 'WORKING' && live.published === published && live.number === number &&
      !!db.prepare('SELECT 1 FROM conversations WHERE sender=? AND expires>?').get(sender, clock());
  }

  async function send(chatId, text) {
    try {
      await call('/sendText', 'POST', { session: 'default', chatId, text, linkPreview: false });
      stats.replies++;
      stats.lastSent = clock();
    } catch (err) {
      stats.failures++;
      throw err;
    }
  }

  async function handle(raw, headers) {
    if (!verifySignature(headers, raw, secret)) return 401;
    let event;
    try { event = JSON.parse(raw); } catch { return 400; }
    const p = event?.payload;
    const now = clock();
    const link = get('link');
    if (!link || changing || event?.event !== 'message' || event.session !== 'default' || event.metadata?.link !== link ||
        !Number.isFinite(event.timestamp) || Math.abs(now - event.timestamp) > maxAge ||
        !Number.isFinite(p?.timestamp) || Math.abs(now - p.timestamp * 1000) > maxAge ||
        p.fromMe !== false || p.hasMedia !== false || p.media || p.mediaUrl || typeof p.body !== 'string' ||
        !p.body.trim() || p.body.length > 204 || typeof p.id !== 'string' || !p.id || p.id.length > 256 ||
        typeof p.from !== 'string' || !/^\d{6,22}@(c\.us|lid)$/.test(p.from) ||
        p.from === event.me?.id || p.from === event.me?.lid || p.from === numberOf(event.me) + '@c.us') return 204;

    const sender = hmac(secret, 'sender:' + link + ':' + p.from);
    // Keep each conversation in order across concurrent webhooks (including STOP).
    if (pending.size >= 300 || (pending.get(sender)?.count || 0) >= 16) return 429;
    const prior = pending.get(sender);
    const revision = epoch;
    const work = (prior?.work || Promise.resolve()).catch(() => {}).then(() => {
      if (epoch !== revision || changing || Math.abs(clock() - now) > maxAge) return 204;
      return respond({ p, event, sender, link, now, revision });
    });
    const entry = { work, count: (prior?.count || 0) + 1 };
    pending.set(sender, entry);
    try { return await work; } finally {
      const last = pending.get(sender);
      if (last === entry) pending.delete(sender);
      else if (last) last.count--;
    }
  }

  async function respond({ p, event, sender, link, now, revision }) {
    const id = hmac(secret, 'message:' + sender + ':' + p.id);
    const word = normalize(p.body).replace(/^(hi|hello|menu|start|stop|ho stop)[!.]+$/, '$1');
    const privateStart = !get('published') && word === normalize(invitation(link));
    const existing = db.prepare('SELECT language FROM conversations WHERE sender=? AND expires>?').get(sender, now);
    if (!existing && !privateStart && !((get('published') || chats) && startWords.includes(word))) return 204;
    if (db.prepare('SELECT 1 FROM receipts WHERE event=?').get(id)) return 204;
    const stopping = stopWords.includes(word) || word === 'ho stop';
    if (stopping) {
      db.prepare('DELETE FROM conversations WHERE sender=?').run(sender);
      await chats?.stop(sender);
    }
    if (atLimit(sender, now)) return 204;

    // Check the live linked identity before accepting an invitation or returning any reply.
    const identity = get('identity');
    const live = await status(null);
    if (identity !== get('identity') || revision !== epoch || changing || live.state !== 'WORKING' || link !== get('link') || atLimit(sender, now) ||
        (numberOf(event.me) && numberOf(event.me) !== live.number) ||
        (live.number + '@c.us') === p.from) return 204;
    if (!live.published && !privateStart && !existing) {
      // HI can request a fresh challenge after STOP or a long absence. An invitation
      // grants no account access. Temporary test aliases must still pass admission.
      const invited = word === 'hi' && db.prepare('SELECT 1 FROM invitations WHERE sender=?').get(sender);
      if (!chats || (!invited && !(await chats.admitted(p.from, live.number))) || changing || revision !== epoch) return 204;
    }
    // Reserve first. An ambiguous send timeout must never result in a duplicate WhatsApp message.
    if (!db.prepare('INSERT OR IGNORE INTO receipts VALUES (?,?,?)').run(id, sender, now).changes) return 204;
    const language = word === 'english' ? 'en' : /[\u0900-\u097f]|^hindi$/.test(word) ? 'hi' : existing?.language || 'en';
    if (!stopping) db.prepare('INSERT OR REPLACE INTO conversations VALUES (?,?,?)').run(sender, language, now + 30 * 60_000);
    let answer;
    if (stopping) {
      answer = language === 'hi' ? 'बातचीत बंद कर दी गई है।' : 'Chat ended. No further replies until you start again.';
      if (chats) answer += language === 'hi'
        ? ' फिर से पुष्टि के लिए HI भेजें और अपना पंजीकृत ईमेल दर्ज करें।'
        : ' Send HI and enter your registered email to verify again.';
    } else if (chats) {
      if (privateStart) db.prepare('INSERT OR IGNORE INTO invitations VALUES (?)').run(sender);
      const context = { from: p.from, sender, word: privateStart ? 'hi' : word, text: p.body.trim(),
        language, number: live.number, published: live.published, revision };
      try { answer = await chats.respond(context); }
      catch {
        answer = language === 'hi' ? 'सेवा उपलब्ध नहीं है। फिर कोशिश करें या STOP भेजें।' :
          'Banking is temporarily unavailable. Try again or send STOP.';
      }
      if (!answer || !(await connected(context))) return 204;
      if (context.unmatched) db.prepare('DELETE FROM conversations WHERE sender=?').run(sender);
    } else {
      answer = reply(privateStart ? 'hi' : word, language);
    }
    try { await send(p.from, answer); } catch { return 502; }
    return 204;
  }
  return { status, change, handle, stats,
    close() { clearInterval(cleanup); chats?.clear(); db.close(); } };
}
module.exports = { createChannel, createClient, numberOf, verifySignature };
