import React, { useEffect, useRef, useState } from 'react';
import { RiCloseLine, RiDownloadLine, RiShareBoxLine } from 'react-icons/ri';
import { isAdminPhone, phoneMessage } from '../../services/adminPhone';

const modes = new Set(['NEFT', 'RTGS', 'IMPS', 'INTERNAL', 'SALARY', 'INTEREST', 'CHARGE', 'REVERSAL', 'SYSTEM', 'SWIFT']);
const statuses = { pending: 'Pending', processing: 'Processing', success: 'Success', failed: 'Failed', reversed: 'Reversed' };

// Render only explicitly selected fields. Never capture the surrounding
// admin UI, free-form descriptions, counterparties, balances or account IDs.
function drawSummary(canvas, tx) {
  const ctx = canvas.getContext('2d');
  ctx.setTransform(3, 0, 0, 3, 0, 0);
  const text = (value, x, y, size, weight, color, align = 'left', limit = 310) => {
    ctx.font = weight + ' ' + size + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(value, x, y, limit);
  };
  const rect = (x,y,w,h,color,r=0) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x,y,w,h,r);
    ctx.fill();
  };
  const date = new Date(tx.created_at || tx.createdAt || NaN);
  const dateText = Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('en-GB', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', timeZone:'UTC' }).format(date) + ' UTC'
    : 'Unavailable';
  const amount = Number(tx.amount);
  const value = tx.amount != null && Number.isFinite(amount)
    ? amount.toLocaleString('en-US', { minimumFractionDigits:2, maximumFractionDigits:2 }) : '—';
  const type = tx.transaction_type === 'credit' ? 'Credit' : tx.transaction_type === 'debit' ? 'Debit' : 'Entry';
  const reference = String(tx.reference_number || '').replace(/[^A-Za-z0-9-]/g, '').slice(-8);
  const status = Object.hasOwn(statuses, tx.status) ? statuses[tx.status] : 'Unknown';
  const dark = '#161b25';
  rect(0,0,360,416,dark);
  rect(24,24,5,19,'#ff5369',2);
  text('Alister Admin',38,39,16,650,'white');
  text('Transaction summary',336,39,12,500,'#cdd4e1','right');
  rect(16,64,328,295,'#f7f8fc',18);
  text(type + '  /  USD',34,98,13,600,'#535d6d');
  text('$' + value,34,143,35,650,dark,'left',290);
  const rows = [
    ['Ledger status',status],
    ['Recorded',dateText],
    ['Mode',modes.has(tx.transfer_mode) ? tx.transfer_mode : 'Other'],
    ['Reference',reference ? '•••• ' + reference : 'Unavailable'],
  ];
  rows.forEach(([label, content], i) => {
    const y = 166 + i*45;
    rect(34,y,292,1,'#dce0e8');
    text(label,34,y+28,13,450,'#545e71');
    text(content,326,y+28,13,600,i === 0 && ['failed','reversed'].includes(tx.status) ? '#ac1a36' : dark,'right',193);
  });
  text('Admin record only · Does not confirm settlement',180,393,12,500,'#e2e7ef','center',326);
}

export default function TransactionShare({ tx, close }) {
  const dialog = useRef(null);
  const canvas = useRef(null);
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    let active = true;
    try {
      drawSummary(canvas.current, tx);
      canvas.current.toBlob(blob => {
        if (!active) return;
        if (blob) setFile(new File([blob], 'Alister-admin-summary.png', { type: 'image/png' }));
        else setError('Could not prepare the summary. Close this preview and retry.');
      }, 'image/png');
    } catch { setError('Could not prepare the summary. Close this preview and retry.'); }
    return () => { active = false; node.close(); };
  }, [tx]);

  const phone = isAdminPhone();
  const canShare = file && (phone || (navigator.share && navigator.canShare?.({ files: [file] })));
  const share = async () => {
    if (!file || busy) return;
    setBusy(true);
    setError('');
    try {
      if (phone) {
        await phoneMessage({ kind: 'shareTransaction', png: canvas.current.toDataURL('image/png').split(',')[1] });
      } else if (canShare) {
        await navigator.share({ files: [file] });
      } else {
        const a = document.createElement('a');
        const url = URL.createObjectURL(file);
        a.href = url;
        a.download = file.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
    } catch (err) {
      if (err.name !== 'AbortError') setError('Sharing stopped. Try again when ready.');
    } finally { setBusy(false); }
  };

  return (
    <dialog className="admin-share" ref={dialog} onCancel={close} aria-label="Share transaction"
      onClick={e => { if (e.target === dialog.current) close(); }}>
      <div className="p-4">
        <div className="flex justify-between items-center mb-2">
          <h2 className="font-semibold text-lg">Share transaction</h2>
          <button type="button" aria-label="Close preview" onClick={close} className="grid min-w-11 min-h-11 place-items-center"><RiCloseLine size={22} /></button>
        </div>
        <canvas ref={canvas} width="1080" height="1248" className="block w-full rounded-xl" role="img"
          aria-label="Transaction summary showing USD amount, ledger status, date, mode and partial reference" />
        <p className="my-3 text-sm text-dark-300" role="status">{error || 'Names, balances and account numbers are hidden.'}</p>
        <button type="button" onClick={share} disabled={busy || !file} className="btn-primary w-full">
          {canShare || phone ? <><RiShareBoxLine /> Share image</> : <><RiDownloadLine /> Save image</>}
        </button>
      </div>
    </dialog>
  );
}
