import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  RiWhatsappLine, RiRefreshLine, RiQrCodeLine, RiShieldCheckLine, RiFileCopyLine,
  RiCheckLine, RiArrowRightUpLine,
} from 'react-icons/ri';
import api from '../../services/api';
import { publicChatURL } from '../../components/public/WhatsAppLink';
import './whatsapp.css';

function Preview({ samples }) {
  const [topic, setTopic] = useState(0);
  const [language, setLanguage] = useState('en');
  const [verified, setVerified] = useState(true);
  const steps = samples[0]?.steps;
  const replies = !verified && steps ? steps : samples.map(s => s.verified || s);
  return (
    <section className="wa-panel wa-preview">
      <div className="wa-row">
        <h2>Reply preview</h2>
        <div className="wa-tabs" aria-label="Preview language">
          {['en', 'hi'].map(lang => <button type="button" key={lang} aria-pressed={language === lang}
            onClick={() => setLanguage(lang)}>{lang === 'en' ? 'English' : 'हिंदी'}</button>)}
        </div>
      </div>
      {steps && <div className="wa-tabs" aria-label="Reply type">
        <button type="button" aria-pressed={!verified} onClick={() => { setVerified(false); setTopic(0); }}>Verification</button>
        <button type="button" aria-pressed={verified} onClick={() => { setVerified(true); setTopic(0); }}>Verified chat</button>
      </div>}
      <label className="wa-label">
        {verified ? 'Preview a menu choice' : 'Preview a verification step'}
        <select value={topic} onChange={e => setTopic(Number(e.target.value))}>
          {replies.map(({ label }, i) => <option key={i} value={i}>{verified && i ? i + '. ' : ''}{label}</option>)}
        </select>
      </label>
      <div className="wa-thread">
        <div className="wa-bubble wa-out">{verified ? topic || 'MENU' : replies[topic]?.message}</div>
        <div className="wa-bubble wa-in" lang={language} aria-live="polite">
          {replies[topic]?.[language]?.split('*').map((part, i) => i % 2 ? <strong key={i}>{part}</strong> : part)}
        </div>
      </div>
      <p className="wa-note">Sample data only. Previewing replies sends no messages.</p>
    </section>
  );
}

const labels = {
  OFFLINE: 'Not connected', STARTING: 'Connecting', SCAN_QR_CODE: 'Waiting for scan',
  STOPPED: 'Stopped', FAILED: 'Connection failed', IDENTIFYING: 'Checking number',
  UNMANAGED: 'Review connection', PASSKEY_REQUIRED: 'Passkey required',
  PASSKEY_CONFIRMATION_REQUIRED: 'Confirm on phone',
};

export default function AdminWhatsAppPage() {
  const [info, setInfo] = useState(null);
  const [samples, setSamples] = useState([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState('');
  const [copied, setCopied] = useState(false);
  const [pairUntil, setPairUntil] = useState(0);
  const seq = useRef(0);
  const working = info?.state === 'WORKING';
  const live = working && info.published;
  const waiting = ['STARTING', 'SCAN_QR_CODE', 'IDENTIFYING'].includes(info?.state);
  const pairing = waiting && pairUntil > Date.now();

  const load = useCallback(async (action = '', number) => {
    const request = ++seq.current;
    const quiet = action === 'poll';
    if (!quiet) { setError(''); setBusy(action || 'refresh'); }
    try {
      const result = action && !quiet
        ? await api.post('/admin/whatsapp/' + action, number ? { number } : {})
        : await api.get('/admin/whatsapp');
      if (seq.current !== request) return;
      const next = result.data.data;
      setInfo(next);
      setError('');
      if (action === 'pair') setPairUntil(Date.now() + 120000);
      if (next.state === 'WORKING' || next.state === 'OFFLINE') setPairUntil(0);
      if (!quiet) { setConfirm(''); setCopied(false); }
    } catch (err) {
      if (seq.current !== request) return;
      setInfo(null);
      setConfirm('');
      setError(err.response?.data?.message || 'Could not check WhatsApp. Try refreshing.');
    } finally { if (seq.current === request) setBusy(''); }
  }, []);

  useEffect(() => {
    let active = true;
    load();
    api.get('/admin/whatsapp/preview').then(({ data }) => {
      if (active) setSamples(data.data);
    }).catch(() => {});
    return () => { active = false; seq.current++; };
  }, [load]);

  useEffect(() => {
    if (!info || busy || confirm || (!working && !pairing)) return;
    const poll = () => { if (!document.hidden) load('poll'); };
    const timer = setInterval(poll, pairing ? 3000 : 20000);
    document.addEventListener('visibilitychange', poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [info, pairing, working, busy, confirm, load]);

  useEffect(() => {
    if (!pairUntil) return;
    const timer = setTimeout(() => setPairUntil(0), Math.max(0, pairUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [pairUntil]);

  const link = working && (live ? publicChatURL : 'https://wa.me/' + info.number + '?text=' + encodeURIComponent(info.invitation));
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setError('');
    } catch { setError('Copy the invitation from the field above and open it on a second phone.'); }
  };
  const canPair = ['OFFLINE', 'FAILED', 'STOPPED', 'SCAN_QR_CODE', 'STARTING'].includes(info?.state);
  return (
    <div className="wa-admin">
      <header className="wa-row">
        <h1 className="page-title">WhatsApp Banking</h1>
        <button className="wa-btn" type="button" disabled={!!busy} onClick={() => load()}>
          <RiRefreshLine />{busy === 'refresh' ? 'Checking…' : 'Refresh'}
        </button>
      </header>
      <div className="wa-columns">
        <div className="wa-main">
          <section className="wa-panel">
            <div className="wa-row">
              <h2 className="wa-row"><RiWhatsappLine size={24} /> Linked account</h2>
              <span className={'wa-status' + (working ? ' wa-ready' : '')} role="status">
                {working ? (live ? 'Published' : 'Private test') : labels[info?.state] || (busy ? 'Checking…' : 'Unavailable')}
              </span>
            </div>
            {error && <p role="alert" className="wa-error">{error}</p>}
            {info && !working && <>
              <p>Use a dedicated number. Linking lets WAHA read incoming messages on that account. WhatsApp may restrict unofficial clients.</p>
              {pairing && (info.qr
                ? <figure className="wa-qr"><img src={info.qr} width="248" height="248" alt="Private WhatsApp pairing QR" />
                    <figcaption>Scan on this screen. Keep this QR private.</figcaption></figure>
                : <p role="status" className="wa-wait">Waiting for WhatsApp to finish connecting…</p>)}
              <ol className="wa-steps">
                <li>Open WhatsApp on the phone you want to link.</li>
                <li>Go to <strong>Settings → Linked devices → Link a device</strong>. On Android, open the three-dot menu first.</li>
                <li>Scan the QR from a second screen. The number stays private until you publish it.</li>
              </ol>
              {info.state === 'UNMANAGED' && <p>Disconnect the unrecognized session before linking a new number.</p>}
              {info.state?.startsWith('PASSKEY') && <p>Check your phone for a WhatsApp confirmation. If it cannot finish, disconnect and use a supported test account.</p>}
              {!pairing && canPair && <button type="button" className="wa-btn wa-primary" disabled={!!busy} onClick={() => load('pair')}>
                <RiQrCodeLine />{busy === 'pair' ? 'Starting…' : 'Show pairing QR'}
              </button>}
            </>}
            {working && <>
              <p className="wa-phone">+{info.number}</p>
              <p>{live ? 'The website and copied chat link open this number. Customers can send HI to verify their registered email.' :
                'Send the prefilled invitation from the WhatsApp number registered to your test customer. Keep the link private.'}</p>
              {!live && <input className="wa-link" value={link} readOnly aria-label="Private test invitation" onFocus={e => e.target.select()} />}
              <div className="wa-actions">
                <button type="button" className="wa-btn" onClick={copy}>
                  {copied ? <RiCheckLine /> : <RiFileCopyLine />}{copied ? 'Copied' : live ? 'Copy chat link' : 'Copy test link'}
                </button>
                <a className="wa-btn" href={link} rel="noopener noreferrer" target="_blank">Open chat <RiArrowRightUpLine /></a>
              </div>
              <dl className="wa-stats">
                <div><dt>Replies sent</dt><dd>{info.stats.replies}</dd></div>
                <div><dt>Failed sends</dt><dd>{info.stats.failures}</dd></div>
                <div><dt>Last reply</dt><dd>{info.stats.lastSent ? new Date(info.stats.lastSent).toLocaleTimeString() : 'None yet'}</dd></div>
              </dl>
              <p className="wa-note">Counts start when the reply service starts. Refresh after sending a test message.</p>
            </>}
            {info && info.state !== 'OFFLINE' && <div className="wa-controls">
              {confirm ? <>
                <p>{confirm === 'publish' ? 'End private tests and publish +' + info.number + '? Verified customers will be able to view balances and recent transactions in WhatsApp. WAHA can read these messages.' :
                  'Disconnect this number? Current sessions, codes and test invitations will expire. Pair a new number and publish it to resume service.'}</p>
                <div className="wa-actions">
                  <button disabled={!!busy} type="button" className="wa-btn wa-primary"
                    onClick={() => load(confirm, confirm === 'publish' ? info.number : undefined)}>
                    {busy ? 'Working…' : confirm === 'publish' ? 'Confirm publication' : 'Disconnect account'}
                  </button>
                  <button disabled={!!busy} type="button" className="wa-btn" onClick={() => setConfirm('')}>Cancel</button>
                </div>
              </> : <div className="wa-actions">
                {working && <button disabled={!!busy} type="button" className="wa-btn wa-primary"
                  onClick={() => live ? load('hide') : setConfirm('publish')}>{live ? 'Return to private test' : 'Publish on website'}</button>}
                <button disabled={!!busy} type="button" className="wa-btn wa-remove" onClick={() => setConfirm('unlink')}>
                  {working ? 'Disconnect' : 'Cancel connection'}
                </button>
              </div>}
            </div>}
          </section>
          <section className="wa-panel">
            <h2 className="wa-row"><RiShieldCheckLine size={20} /> Customer verification</h2>
            <ol className="wa-steps">
              <li>{live ? 'Send HI from the WhatsApp number registered to an active account.' : 'Send the private invitation from a registered WhatsApp number.'} Unrecognized numbers get no account access.</li>
              <li>Enter the registered email address in the chat. Only a match triggers an email.</li>
              <li>Reply in the same WhatsApp chat with the full CHAT- code from the registered email. Never send a login or payment OTP.</li>
              <li>After the welcome message, send 1 for balance, 2 for transactions, MENU for all choices or STOP to sign out.</li>
            </ol>
            <p className="wa-note">Email codes expire in 5 minutes. After 20 minutes of inactivity or STOP, send HI and verify again.</p>
            <p className="wa-note">WAHA can read incoming messages and replies. To switch numbers, disconnect, scan the QR with the new phone and select Publish on website. Existing public links will follow the new number.</p>
          </section>
        </div>
        {samples.length > 0 && <Preview samples={samples} />}
      </div>
    </div>
  );
}
