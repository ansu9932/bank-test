// The Android WebView exposes this channel only to the admin origin. Replies
// are correlated because a page can request identity while another call runs.
let nextId = 0;
const waiting = new Map();
function androidMessage(channel, message) {
  if (!channel.onmessage) channel.onmessage = event => {
    const { id, result, error } = JSON.parse(event.data);
    const pending = waiting.get(id);
    if (!pending) return;
    waiting.delete(id);
    clearTimeout(pending.timer);
    if (error) pending.reject(new Error(error));
    else pending.resolve(result);
  };
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error('Phone request timed out.'));
    }, 120000);
    waiting.set(id, { resolve, reject, timer });
    try {
      channel.postMessage(JSON.stringify({ ...message, id }));
    } catch (err) {
      waiting.delete(id);
      clearTimeout(timer);
      reject(err);
    }
  });
}

// Only the server's paired public keys establish identity. The marker just
// lets older builds fail closed when the native handler is unavailable.
export const supportsUserDeletion = () => Number(navigator.userAgent.match(/\bAlisterIOSBuild\/(\d+)/)?.[1]) >= 5;
export const isAdminPhone = () => /\bAlisterAdmin\//.test(navigator.userAgent);
export async function phoneMessage(message) {
  if (window.AlisterAndroid) return androidMessage(window.AlisterAndroid, message);
  const handler = window.webkit?.messageHandlers?.adminPhone;
  if (!handler) throw Error('Install the latest Alister Admin app.');
  return handler.postMessage(message);
}

async function digest(input) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

export async function signPhoneRequest(config, token) {
  const method = config.method.toUpperCase();
  if (['GET', 'HEAD', 'OPTIONS'].includes(method) || config.url === '/admin/device-check') return;
  const login = config.url === '/admin/phone-session';
  const target = new URL(config.baseURL.replace(/\/$/, '') + '/' + config.url.replace(/^\//, ''));
  if (target.origin !== 'https://api.alisterbank.online' || !target.pathname.startsWith('/api/admin/')) {
    throw Error('Unknown admin destination.');
  }
  const deletingUser = method === 'DELETE' &&
    /^\/api\/admin\/users\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(target.pathname);
  let body;
  if (config.data instanceof FormData) {
    const hashes = [];
    for (const file of config.data.getAll('files')) hashes.push(await digest(await file.arrayBuffer()));
    body = await digest(hashes.join('\n'));
    config.headers['X-Admin-Files'] = body;
  } else {
    // Freeze the exact UTF-8 payload before asking for authorization.
    if (config.data !== undefined) config.data = JSON.stringify(config.data);
    body = await digest(config.data ?? '');
  }
  try {
    const proof = await phoneMessage({
      kind: login ? 'login' : deletingUser ? 'deleteUser' : 'action', method, path: target.pathname + target.search,
      session: await digest(login ? '' : token), body,
    });
    if (!proof?.signature || !proof?.time) throw Error('Missing signature');
    config.headers['X-Admin-Time'] = proof.time;
    config.headers['X-Admin-Signature'] = proof.signature;
  } catch {
    const error = new Error('Verification cancelled. No change was sent.');
    error.response = { data: { message: error.message } };
    throw error;
  }
}
