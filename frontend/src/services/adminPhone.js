// Only the server's paired public keys establish identity. The marker just
// lets older builds fail closed when the native handler is unavailable.
export const isAdminPhone = () => /\bAlisterAdmin\//.test(navigator.userAgent);
export async function phoneMessage(message) {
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
      kind: login ? 'login' : 'action', method, path: target.pathname + target.search,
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
