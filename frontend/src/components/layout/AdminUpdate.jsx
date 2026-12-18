import { useEffect, useState } from 'react';
import { isAdminPhone, phoneMessage } from '../../services/adminPhone';

const webBuild = import.meta.env.VITE_ADMIN_WEB_BUILD;
const androidBuild = Number(navigator.userAgent.match(/\bAlisterAndroidBuild\/(\d+)/)?.[1] || 1);
const isAndroid = /\bAndroid\b/.test(navigator.userAgent);
const ackKey = 'alister-admin-web-release';

export default function AdminUpdate() {
  const [release, setRelease] = useState(null);
  const [loading, setLoading] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [dismissed, setDismissed] = useState(null);

  useEffect(() => {
    if (!isAdminPhone()) return;
    let active = true;
    const check = async () => {
      try {
        const response = await fetch('/admin/releases/latest.json', { cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json();
        if (active && /^[a-f0-9]{7,40}$/.test(data.web)) setRelease(data);
      } catch { /* The current panel keeps working if the release check fails. */ }
    };
    const onVisible = () => { if (!document.hidden) check(); };
    check();
    const timer = setInterval(onVisible, 5 * 60 * 1000);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  if (!release) return null;
  const apk = release.android;
  const validApk = Number.isSafeInteger(apk?.build) && apk.build > androidBuild &&
    apk.path === `/admin/releases/Alister-Admin-${apk.build}.apk` && /^[a-f0-9]{64}$/.test(apk.sha256);
  const needsAndroid = isAndroid && validApk;
  const oldPanel = webBuild && webBuild !== release.web;
  const showNewPanel = Date.now() < Date.parse(release.announceUntil) &&
    sessionStorage.getItem(ackKey) !== release.web;
  const notice = needsAndroid ? `android-${apk.build}` : release.web;
  if ((!needsAndroid && !oldPanel && !showNewPanel) || dismissed === notice) return null;

  async function update() {
    if (needsAndroid) {
      if (androidBuild < 2) {
        setFallback(true);
        return;
      }
      setLoading(true);
      try {
        await phoneMessage({ kind: 'installUpdate', build: apk.build, sha256: apk.sha256 });
      } catch {
        setFallback(true);
      } finally {
        setLoading(false);
      }
      return;
    }
    sessionStorage.setItem(ackKey, release.web);
    const url = new URL(window.location.href);
    url.searchParams.set('release', release.web);
    window.location.replace(url);
  }

  return (
    <section className="m-3 rounded-xl border border-brand-400/40 bg-dark-800 p-3 text-white" aria-label="Admin update">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-semibold text-sm">Update available</p>
          <p className="text-xs text-dark-300">{needsAndroid ? `Alister Admin for Android ${apk.version}` : 'The latest admin panel is ready.'}</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={update} disabled={loading} className="bg-brand-500 rounded-lg px-3 min-h-11 text-sm font-semibold">
            {loading ? 'Preparing…' : 'Update now'}
          </button>
          <button type="button" onClick={() => setDismissed(notice)} className="px-2 min-h-11 text-sm text-dark-200">Later</button>
        </div>
      </div>
      {fallback && (
        <div className="mt-3">
          <p className="text-xs">Open this link in Chrome on your Android phone and install the update.</p>
          <input readOnly aria-label="APK download link" className="mt-2 w-full rounded-lg bg-black/30 p-2 text-sm"
            value={window.location.origin + apk.path} onFocus={(event) => event.target.select()} />
        </div>
      )}
    </section>
  );
}
