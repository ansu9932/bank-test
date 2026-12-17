import React from 'react';
import { ArrowRight, Check, Download } from 'lucide-react';

export default function SuccessScreen({ receipt, onFinish }) {
  const reference = receipt?.reference;
  const submitted = receipt?.submittedAt ? new Date(receipt.submittedAt) : null;
  const when = submitted && !Number.isNaN(submitted.getTime()) ? submitted.toLocaleString() : '';

  function downloadReceipt() {
    const lines = ['Alister Bank — Video KYC submission', `Reference ${reference}`];
    if (when) lines.push(`Submitted ${when}`);
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `VKYC-${reference}.txt`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section className="w-full max-w-md mx-auto px-4 pb-8 text-center">
      <div className="mx-auto mb-4 w-14 h-14 rounded-full bg-green-100 text-green-700 grid place-items-center">
        <Check size={30} aria-hidden="true" />
      </div>
      <h1 className="vkyc-heading text-2xl font-bold text-[#0A0A0A]">
        {receipt?.stored ? 'Verification photos submitted' : 'Practice scan complete'}
      </h1>
      <p className="mt-2 mb-6 text-sm text-[#0A0A0A]/75">
        {receipt?.stored ? 'Check your registered email for your account setup link.' : 'Use your verification email to submit photos for your account.'}
      </p>
      {reference && (
        <div className="rounded-xl bg-[#F4F4F5] p-4 mb-4 text-left text-sm">
          <p className="font-semibold mb-1">Submission reference</p>
          <p className="font-mono break-all">{reference}</p>
          {when && <p className="mt-2 text-[#0A0A0A]/70">{when}</p>}
        </div>
      )}
      <div className="flex flex-wrap gap-3">
        {reference && (
          <button type="button" onClick={downloadReceipt} className="flex-1 min-h-[48px] px-3 rounded-xl border border-[#0A0A0A]/30 text-sm font-semibold inline-flex items-center justify-center gap-2">
            <Download size={17} aria-hidden="true" /> Download receipt
          </button>
        )}
        <button type="button" onClick={onFinish} className="btn-primary flex-1 min-h-[48px] inline-flex items-center justify-center gap-2">
          Finish <ArrowRight size={17} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
