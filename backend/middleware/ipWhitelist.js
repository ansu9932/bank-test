const { isIP } = require('node:net');

const normalizeIp = (value) => {
  const ip = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4) return ip.slice(7);
  if (isIP(ip) === 4) return ip;
  if (isIP(ip) === 6 && !ip.includes('%')) {
    return new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  }
  return null;
};

function isStaticAdminIp(ip) {
  const normalized = normalizeIp(ip);
  const allowed = [
    '2401:4900:4bc7:519a:c82c:6453:169f:145e',
    '103.199.209.214',
    ...(process.env.ADMIN_ALLOWED_IPS || '').split(','),
  ];
  return Boolean(normalized && allowed.some((entry) => normalizeIp(entry) === normalized));
}

function isAdminDeviceNetworkAllowed(device, ip) {
  const normalized = normalizeIp(ip);
  return Boolean(device?.status === 'approved' && normalized && (
    isStaticAdminIp(normalized) || device.allow_ip_roaming || normalizeIp(device.approved_ip) === normalized
  ));
}

module.exports = { normalizeIp, isStaticAdminIp, isAdminDeviceNetworkAllowed };
