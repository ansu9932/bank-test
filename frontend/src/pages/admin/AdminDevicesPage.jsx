import React, { useEffect, useState } from 'react';
import { RiRefreshLine, RiCheckLine, RiCloseLine, RiShieldKeyholeLine } from 'react-icons/ri';
import api from '../../services/api';
import toast from 'react-hot-toast';
import { safeFormat } from '../../utils/dateHelpers';

const statusBadge = { approved: 'badge-success', pending: 'badge-warning', revoked: 'badge-danger' };

function needsNetworkApproval(device) {
  return !device.isPhone && device.status === 'approved' && !device.allow_ip_roaming && device.ip_address !== device.approved_ip;
}

export default function AdminDevicesPage() {
  const [devices, setDevices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(null); // `${id}:${action}`

  const headers = { Authorization: `Bearer ${localStorage.getItem('adminToken')}` };

  const fetchDevices = async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/admin/devices', { headers });
      setDevices(data.data.devices);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to fetch devices');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchDevices(); /* eslint-disable-next-line */ }, []);

  const testBiometrics = async () => {
    setActing('test');
    try {
      await api.post('/admin/test-face-id', {});
      toast.success('Biometrics verified. No account changes were made.');
    } catch (err) {
      if (err.response?.status !== 403) toast.error(err.response?.data?.message || 'Verification failed. Try again.');
    } finally {
      setActing(null);
    }
  };

  const act = async (device, action, allowIpRoaming = false) => {
    const { id } = device;
    if (device.isPhone && action === 'approve' && device.status !== 'approved' &&
        !window.confirm('Only link your account if this reference matches your phone. Confirm ' + device.device_id.slice(4, 20) + '?')) return;
    setActing(`${id}:${action}`);
    try {
      const body = action === 'approve' ? { ipAddress: device.ip_address, allowIpRoaming, linkPhone: Boolean(device.isPhone) } : {};
      const { data } = await api.post(`/admin/devices/${id}/${action}`, body, { headers });
      toast.success(data.message || `Device ${action}d`);
      fetchDevices();
    } catch (err) {
      toast.error(err.response?.data?.message || `Failed to ${action} device`);
    } finally {
      setActing(null);
    }
  };

  // This device (the one currently in use) so we can highlight it.
  const myDeviceId = localStorage.getItem('adminDeviceId');
  const pendingCount = devices.filter((d) => d.status === 'pending' || needsNetworkApproval(d)).length;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="page-title flex items-center gap-2"><RiShieldKeyholeLine /> Admin devices</h1>
          <p className="text-dark-300 text-sm mt-0.5">
            Only approved devices can sign in to the admin panel.
            {pendingCount > 0 && <span className="text-yellow-400"> · {pendingCount} pending</span>}
          </p>
        </div>
        <button onClick={fetchDevices} className="btn-ghost min-w-11 shrink-0" aria-label="Refresh devices"><RiRefreshLine /></button>
      </div>

      {loading ? (
        <div className="glass-card p-8 text-center"><div className="spinner w-8 h-8 mx-auto" style={{ borderWidth: 3 }} /></div>
      ) : devices.length === 0 ? (
        <div className="glass-card p-8 text-center text-dark-400 text-sm">No devices yet.</div>
      ) : (
        <div className="space-y-3">
          {devices.map((d) => {
            const isMine = d.device_id === myDeviceId;
            const android = d.isPhone && d.device_id.startsWith('and-');
            const biometric = android ? 'biometrics' : 'Face ID';
            const installReference = d.isPhone ? d.device_id.slice(4, 20) : null;
            return (
              <div key={d.id} className="glass-card p-3 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-white text-sm font-medium">{installReference ? (android ? 'Alister Admin on Android' : 'Alister Admin on iPhone') : d.label || 'Unknown device'}</p>
                    <span className={`badge ${statusBadge[d.status]} text-[10px]`}>{d.status}</span>
                    {isMine && <span className="badge badge-info text-[10px]">This device</span>}
                  </div>
                  {!d.isPhone && <p className="text-dark-400 text-[11px] mt-1 font-mono truncate">{d.device_id}</p>}
                  {installReference && (
                    <p className="text-dark-300 text-xs mt-1 break-all">Phone reference {installReference}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-dark-400 mt-1">
                    {!d.isPhone && d.ip_address && <span>Latest IP {d.ip_address}</span>}
                    <span>Added {safeFormat(d.created_at || d.createdAt, 'dd MMM yyyy HH:mm')}</span>
                    {d.last_seen_at && <span>· Last seen {safeFormat(d.last_seen_at, 'dd MMM HH:mm')}</span>}
                  </div>
                  {d.status === 'approved' && (
                    <p className="text-dark-400 text-[11px] mt-1">
                      {d.isPhone ? `All networks · ${biometric} for changes` : d.allow_ip_roaming ? 'Changing IPs allowed' : d.approved_ip ? `Approved IP ${d.approved_ip}` : 'Uses a configured admin IP'}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap sm:flex-col gap-2 flex-shrink-0">
                  {(d.status !== 'approved' || needsNetworkApproval(d)) && (
                    <button
                      onClick={() => act(d, 'approve', Boolean(installReference))}
                      disabled={acting === `${d.id}:approve`}
                      className="inline-flex min-h-11 items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 transition-colors disabled:opacity-50"
                    >
                      <RiCheckLine /> {installReference ? 'Link account and approve' : 'Approve current IP'}
                    </button>
                  )}
                  {d.isPhone && isMine && d.status === 'approved' && (
                    <button type="button" onClick={testBiometrics} className="btn-secondary text-sm" disabled={Boolean(acting)}>
                      {acting === 'test' ? 'Verifying…' : `Test ${biometric}`}
                    </button>
                  )}
                  {!d.isPhone && d.status === 'approved' && (
                    <button type="button" onClick={() => act(d, 'approve', !d.allow_ip_roaming)}
                      disabled={Boolean(acting)} className="btn-ghost text-xs">
                      {d.allow_ip_roaming ? 'Require approved IP' : 'Allow changing IPs'}
                    </button>
                  )}
                  {d.status !== 'revoked' && (
                    <button
                      onClick={() => act(d, 'revoke')}
                      disabled={acting === `${d.id}:revoke`}
                      className="inline-flex min-h-11 items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-red-500/15 text-red-300 hover:bg-red-500/25 transition-colors disabled:opacity-50"
                    >
                      <RiCloseLine /> Revoke
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="glass-card p-4 text-[12px] text-dark-300 leading-relaxed">
        <p className="text-white text-sm font-medium mb-1">How device approval works</p>
        <p>Match the reference on your phone before linking your account. Approved phones can use any network.</p>
        <p>Browsers stay on their approved network unless you allow changing IPs.</p>
        <p><strong>Revoke</strong> immediately cuts off the device and its signed-in sessions.</p>
      </div>
    </div>
  );
}
