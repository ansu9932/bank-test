import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { safeFormat } from '../../utils/dateHelpers';

const path = '/admin/activation-payments';
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

function showMailStatus(mail, successMessage) {
  if (mail === 'sent') toast.success(successMessage);
  else if (mail === 'sending') toast('Email delivery is in progress. Refresh to check its status.');
  else toast.error('The record was saved, but the email failed. Use Retry email on its row.');
}

export default function AdminActivationPaymentsPage() {
  const [search, setSearch] = useState('');
  const [users, setUsers] = useState([]);
  const [userId, setUserId] = useState('');
  const [amountInr, setAmountInr] = useState('');
  const [paymentUrl, setPaymentUrl] = useState('');
  const [payments, setPayments] = useState(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(null);

  async function loadPayments(nextPage) {
    const { data } = await api.get(path, { params: { page: nextPage } });
    setPayments(data.data.payments);
    setTotal(data.data.total);
    setPage(data.data.page);
  }

  useEffect(() => {
    loadPayments(1).catch(() => toast.error('Could not load activation payments.'));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get(`${path}/customers`, {
          params: { search }, signal: controller.signal,
        });
        setUsers(data.data.users);
      } catch (err) {
        if (!controller.signal.aborted) toast.error('Could not load eligible users.');
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search]);

  async function send(event) {
    event.preventDefault();
    setBusy('send');
    try {
      const { data } = await api.post(path, { userId, amountInr, paymentUrl });
      showMailStatus(data.data.mail, 'Deposit request emailed. Active customers can also pay from their dashboard.');
      setAmountInr('');
      setPaymentUrl('');
      setUserId('');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not send the deposit request.');
    } finally {
      await loadPayments(1).catch(() => toast.error('Could not refresh the payment list.'));
      setBusy(null);
    }
  }

  async function act(payment, action) {
    setBusy(payment.id);
    try {
      const { data } = await api.post(`${path}/${payment.id}/${action}`);
      showMailStatus(data.data.mail, action === 'confirm'
        ? `${data.message} ${data.data.accountStatus === 'frozen' ? 'Account requires an admin unlock.' : 'Receipt sent.'}`
        : 'Email sent.');
      setEditing(null);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not update this deposit.');
    } finally {
      await loadPayments(page).catch(() => toast.error('Could not refresh the payment list.'));
      setBusy(null);
    }
  }

  function openPage(nextPage) {
    loadPayments(nextPage).catch(() => toast.error('Could not refresh the payment list.'));
  }

  return (
    <div className="space-y-6">
      <h1 className="page-title">Activation payments</h1>
      <form onSubmit={send} className="glass-card p-5 space-y-4">
        <div>
          <h2 className="text-white font-semibold">Send an activation deposit request</h2>
          <p className="text-sm text-dark-300 mt-1">Use a separate gateway link for this customer and check that the INR amount matches checkout. The email and active dashboard use the same link.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm text-dark-300 space-y-1.5">
            <span className="block">Find a user</span>
            <input className="input-field w-full" value={search} onChange={(event) => {
              setSearch(event.target.value);
              setUserId('');
            }} placeholder="Name, email or customer ID" />
          </label>
          <label className="text-sm text-dark-300 space-y-1.5">
            <span className="block">User</span>
            <select className="input-field w-full" required value={userId} onChange={(event) => setUserId(event.target.value)}>
              <option value="">Select a user</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>{user.first_name} {user.last_name} · {user.email}{user.account?.status === 'frozen' ? ' · Frozen' : ''}</option>
              ))}
            </select>
          </label>
          <label className="text-sm text-dark-300 space-y-1.5">
            <span className="block">Amount in INR</span>
            <input className="input-field w-full" type="number" inputMode="decimal" min="0.01"
              max="9999999999.99" step="0.01" required value={amountInr} onChange={(event) => setAmountInr(event.target.value)} />
          </label>
          <label className="text-sm text-dark-300 space-y-1.5">
            <span className="block">Payment gateway link</span>
            <input className="input-field w-full" type="url" maxLength={2048} required
              placeholder="https://" value={paymentUrl} onChange={(event) => setPaymentUrl(event.target.value)} />
          </label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-dark-300">
            Check payment status in the gateway. The USD credit uses the rate at send time and posts only after approval.{' '}
            <a className="underline" href="https://www.exchangerate-api.com" target="_blank" rel="noreferrer">Rates By Exchange Rate API</a>
          </p>
          <button type="submit" className="btn-primary" disabled={Boolean(busy)}>{busy === 'send' ? 'Sending…' : 'Send payment email'}</button>
        </div>
      </form>

      <section className="space-y-3" aria-labelledby="activation-history">
        <div className="flex items-center justify-between gap-3">
          <h2 id="activation-history" className="text-white font-semibold">Payment requests</h2>
          <button type="button" className="btn-ghost" onClick={() => openPage(page)}>Refresh</button>
        </div>
        {payments === null && <p className="text-dark-300 text-sm">Loading payment requests…</p>}
        {payments?.length === 0 && <p className="glass-card p-5 text-dark-300 text-sm">No payment requests yet.</p>}
        {payments?.map((payment) => {
          const confirmed = Boolean(payment.confirmed_at);
          const mailSent = confirmed ? payment.receipt_sent_at : payment.request_sent_at;
          return (
            <article key={payment.id} className="glass-card p-4 space-y-3">
              <div className="flex flex-wrap justify-between items-start gap-3">
                <div className="min-w-0">
                  <h3 className="text-white font-medium break-words">{payment.customer?.email || 'Former customer'}</h3>
                  <p className="text-sm text-dark-300">{inr.format(payment.amount_inr)} INR payment · {usd.format(payment.amount_usd)} USD credit</p>
                  <p className="text-xs text-dark-400 mt-1">
                    {confirmed ? `Reference ${payment.reference_number}` : `Requested ${safeFormat(payment.created_at ?? payment.createdAt, 'dd MMM yyyy HH:mm')}`}
                  </p>
                  {!confirmed && payment.account?.activation_deposit_due_at && (
                    <p className="text-xs text-dark-300 mt-1">Activation deadline {safeFormat(payment.account.activation_deposit_due_at, 'dd MMM yyyy HH:mm')}</p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={confirmed ? 'badge badge-success' : 'badge badge-warning'}>
                    {confirmed ? 'Credited' : payment.reported_paid_at ? 'Customer reported paid' : mailSent ? 'Awaiting verification' : 'Email pending'}
                  </span>
                  {payment.account?.status === 'frozen' && <span className="badge badge-danger">Account frozen</span>}
                  {!mailSent && (
                    <button type="button" className="btn-ghost" disabled={Boolean(busy)} onClick={() => act(payment, 'retry-email')}>
                      Retry {confirmed ? 'receipt' : 'email'}
                    </button>
                  )}
                  {mailSent && !confirmed && editing !== payment.id && (
                    <button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={() => setEditing(payment.id)}>
                      Review deposit
                    </button>
                  )}
                </div>
              </div>
              {editing === payment.id && !confirmed && (
                <div className="border-t border-white/10 pt-3 text-sm text-dark-300 flex flex-wrap items-center gap-3">
                  <p>Verify a successful payment of {inr.format(payment.amount_inr)} INR in the gateway for this customer before crediting {usd.format(payment.amount_usd)} USD.</p>
                  <button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={() => act(payment, 'confirm')}>Approve and credit</button>
                  <button type="button" className="btn-ghost" disabled={Boolean(busy)} onClick={() => setEditing(null)}>Cancel</button>
                </div>
              )}
            </article>
          );
        })}
        {total > 30 && (
          <div className="flex items-center justify-end gap-3">
            <button type="button" className="btn-ghost" disabled={page <= 1} onClick={() => openPage(page - 1)}>Previous</button>
            <span className="text-sm text-dark-300">Page {page}</span>
            <button type="button" className="btn-ghost" disabled={page * 30 >= total} onClick={() => openPage(page + 1)}>Next</button>
          </div>
        )}
      </section>
    </div>
  );
}
