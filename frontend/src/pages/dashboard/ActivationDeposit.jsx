import React, { useEffect, useRef, useState } from 'react';
import { RiCloseLine, RiExternalLinkLine, RiTimeLine } from 'react-icons/ri';
import appStorage from '../../services/appStorage';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function checkoutUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url;
  } catch { /* Leave checkout unavailable for a missing or malformed link. */ }
  return null;
}

function countdown(seconds) {
  const two = (value) => String(Math.floor(value)).padStart(2, '0');
  return `${Math.floor(seconds / 86400)}d ${two(seconds / 3600 % 24)}h ${two(seconds / 60 % 60)}m ${two(seconds % 60)}s`;
}

export default function ActivationDeposit({ account, registeredEmail, panelRef }) {
  const dialog = useRef(null);
  const [now, setNow] = useState(Date.now);
  const [opened, setOpened] = useState(false);
  const [dismissed, setDismissed] = useState(() =>
    appStorage.getItem('activationNoticeSeen') === appStorage.getItem('loginTime'));
  const payment = account.activation_payment;
  const end = Date.parse(account.activation_deposit_due_at) || 0;
  const remaining = Math.max(0, Math.ceil((end - now) / 1000));
  const frozen = account.status !== 'active';
  const expired = Boolean(end && !remaining && !account.activation_deposit_done);
  const reported = Boolean(payment?.reported_paid_at);
  const running = Boolean(end && !expired && !frozen && !account.activation_deposit_done);
  const checkout = !reported && !expired && !frozen && payment && checkoutUrl(payment.payment_url);
  const showDialog = Boolean(checkout && !dismissed && window.HTMLDialogElement?.prototype.showModal);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);

  useEffect(() => {
    if (!showDialog) return;
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, [showDialog]);

  function dismiss() {
    appStorage.setItem('activationNoticeSeen', appStorage.getItem('loginTime'));
    setDismissed(true);
  }

  const title = frozen ? 'Account frozen' : expired ? 'Activation deadline passed'
    : reported ? 'Deposit awaiting approval' : 'Activation deposit';
  const details = (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 id="activation-title" className="font-semibold text-white text-base">{title}</h2>
        {showDialog && (
          <button type="button" aria-label="Close deposit reminder" className="btn-ghost -mr-2 -my-2 min-h-11 min-w-11 justify-center" onClick={dismiss}>
            <RiCloseLine className="text-xl" />
          </button>
        )}
      </div>
      {running && (
        <p className="activation-countdown flex items-center gap-2 mt-2 font-mono text-sm font-semibold tabular-nums text-amber-200" role="timer" aria-label="Time remaining">
          <RiTimeLine aria-hidden="true" />{countdown(remaining)} left
        </p>
      )}
      {expired || frozen ? (
        <p className="text-sm text-slate-300 mt-2">Contact support to request an account unlock.</p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4 mt-3">
          <div className="min-w-0 flex-1 basis-64">
            {payment && (
              <>
                <p className="text-2xl font-semibold text-white tabular-nums break-words">{inr.format(payment.amount_inr)} INR</p>
                <p className="text-sm text-slate-300 mt-1">You’ll receive <strong className="text-white">{usd.format(payment.amount_usd)} USD</strong> after approval.</p>
              </>
            )}
            {checkout && (
              <p className="text-sm text-slate-300 mt-2">
                {registeredEmail ? (
                  <>
                    We also sent your deposit link to
                    <strong className="block break-all text-white">{registeredEmail}</strong>
                  </>
                ) : 'We also sent your deposit link to your registered email address.'}
              </p>
            )}
            <p className="text-sm text-slate-300 mt-2" role="status">
              {reported ? 'An administrator will verify your payment before crediting your account. Please don’t pay again.'
                : checkout && opened ? 'If payment was successful, wait for administrator approval. Only retry if checkout failed or you cancelled.'
                : checkout ? 'Pay only once. An administrator will verify your payment.'
                : payment ? 'Your payment link is unavailable. Contact support before paying.'
                : 'We’ll email your payment link and show it here with the amount due.'}
            </p>
            {running && <p className="text-xs text-slate-400 mt-2">Your account will freeze if the deposit is unconfirmed at the deadline.</p>}
          </div>
          {checkout && (
            <a className={`btn-primary min-h-11 w-full ${showDialog ? '' : 'sm:w-auto sm:min-w-52'}`}
              href={checkout.href} target="_blank" rel="noopener noreferrer" aria-label="Complete deposit (opens in a new tab)"
              onClick={() => { setOpened(true); dismiss(); }}>
              Complete deposit <RiExternalLinkLine aria-hidden="true" />
            </a>
          )}
        </div>
      )}
    </>
  );

  if (showDialog) {
    return (
      <dialog ref={dialog} onCancel={dismiss} aria-labelledby="activation-title"
        className="!m-auto w-[calc(100%-2rem)] max-w-md bg-dark-800 rounded-2xl border border-white/10 p-6 shadow-2xl backdrop:bg-black/70">
        {details}
      </dialog>
    );
  }
  return (
    <section ref={panelRef} tabIndex={-1} aria-labelledby="activation-title"
      className={`rounded-2xl border p-5 ${expired || frozen ? 'border-red-500/30 bg-red-500/10' : 'border-amber-500/30 bg-amber-500/10'}`}>
      {details}
    </section>
  );
}
