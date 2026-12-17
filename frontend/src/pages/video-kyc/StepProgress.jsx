import React from 'react';

const STEPS = ['Consent', 'Face position', 'Face movement', 'Selfie', 'ID scan', 'Photo review'];

export default function StepProgress({ current, dark = false }) {
  const done = current >= STEPS.length;
  return (
    <nav aria-label="Verification progress" className="w-full max-w-2xl mx-auto px-4 space-y-2">
      <p className={`text-sm font-semibold ${dark ? 'text-white' : 'text-[#0a0a0a]'}`}>
        {done ? 'Photos complete' : `Step ${current + 1} of ${STEPS.length} · ${STEPS[current]}`}
      </p>
      <div className="flex gap-1.5" aria-hidden="true">
        {STEPS.map((step, index) => (
          <span key={step} className={`h-1 rounded-full flex-1 ${index <= current ? 'bg-red-500' : dark ? 'bg-white/25' : 'bg-slate-200'}`} />
        ))}
      </div>
    </nav>
  );
}
