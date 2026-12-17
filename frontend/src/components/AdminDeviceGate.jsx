import { Navigate } from 'react-router-dom';
import { isAdminPhone, phoneMessage } from '../services/adminPhone';
import React, { useEffect, useState } from 'react';
import api from '../services/api';
import PageLoader from './common/PageLoader';
import NotFoundPage from '../pages/NotFoundPage';

export function getAdminDeviceId() {
  let id = localStorage.getItem('adminDeviceId');
  if (!id || !/^[a-zA-Z0-9-]{16,100}$/.test(id)) {
    id = crypto.randomUUID?.() || Array.from(
      crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')
    ).join('');
    localStorage.setItem('adminDeviceId', id);
  }
  return id;
}

export default function AdminDeviceGate({ children }) {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const phone = isAdminPhone();
  const [reference, setReference] = useState('');
  const approvalInstructions = phone
    ? 'Match this reference in Admin → Devices on your Mac, then approve this iPhone. This screen updates automatically.'
    : 'Ask a super-admin to approve this browser and network. This screen updates automatically.';

  useEffect(() => {
    let active = true;
    let timer;
    async function check() {
      try {
        const identity = phone ? await phoneMessage({ kind: 'identity' }) : { deviceId: getAdminDeviceId() };
        if (!active) return;
        if (phone) {
          localStorage.setItem('adminDeviceId', identity.deviceId);
          setReference(identity.deviceId.slice(4, 20));
        }
        const { data } = await api.post('/admin/device-check', identity);
        if (!active) return;
        if (phone && data.data.allowed) {
          const session = await api.post('/admin/phone-session', { deviceId: identity.deviceId });
          if (!active || !session.data.data.token) throw Error('Sign in failed');
          localStorage.setItem('adminToken', session.data.data.token);
        }
        if (!active) return;
        setResult(data.data);
        if (data.data.pending) timer = setTimeout(check, 8000);
      } catch {
        if (active) setResult({ unavailable: true });
      }
    }
    check();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [attempt, phone]);

  if (!result) return <PageLoader />;
  if (result.allowed && phone && window.location.pathname.startsWith('/admin/login')) {
    return <Navigate to="/admin" replace />;
  }
  if (result.allowed) return children;
  if (!phone && !result.pending && !result.unavailable) return <NotFoundPage />;
  return (
    <main className="min-h-screen grid place-items-center bg-dark-900 p-6">
      <section className="rounded-2xl border border-white/10 bg-[#191b20] max-w-md w-full p-6 space-y-4">
        <h1 className="text-xl font-semibold text-white">
          {result.pending ? 'Waiting for device approval' : 'Device check unavailable'}
        </h1>
        <p className="text-sm text-slate-300">
          {result.pending
            ? approvalInstructions
            : 'Try the device check again in a moment.'}
        </p>
        {result.pending && reference && (
          <p className="text-sm text-slate-300">Phone reference <span className="font-mono text-white break-all">{reference}</span></p>
        )}
        {!phone && result.ip && <p className="text-sm text-slate-300">Request IP <span className="font-mono text-white">{result.ip}</span></p>}
        <button type="button" className="btn-primary" onClick={() => setAttempt((value) => value + 1)}>
          Check again
        </button>
      </section>
    </main>
  );
}
