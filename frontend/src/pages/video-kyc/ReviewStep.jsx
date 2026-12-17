import React from 'react';
import { motion } from 'framer-motion';
import { RefreshCw, Camera, ShieldCheck, Loader2 } from 'lucide-react';

/**
 * Final review of both captures, with rescan and retake options.
 */
export default function ReviewStep({
  selfie, idPhoto, idTypeLabel, ocrEmpty, error,
  onRetakeSelfie, onRescanId, onSubmit, submitting,
}) {
  const canSubmit = Boolean(selfie && idPhoto) && !submitting;

  return (
    <motion.div
      key="review"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -20 }}
      className="w-full max-w-md mx-auto px-4 pb-8"
    >
      <h2 className="vkyc-heading text-2xl font-bold text-[#0A0A0A] text-center mb-1">
        Review your photos
      </h2>
      <p className="text-sm text-[#0A0A0A]/60 text-center mb-4 leading-relaxed">
        Check that your selfie and ID photo are clear before submitting.
      </p>

      {idTypeLabel && (
        <div className="flex justify-center mb-4">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#F4F4F5] text-xs font-semibold text-[#0A0A0A]/75">
            <ShieldCheck size={14} className="text-[#DC2626]" aria-hidden="true" />
            Detected: {idTypeLabel}
          </span>
        </div>
      )}

      {ocrEmpty && (
        <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-950" role="status">
          ID text couldn’t be read automatically. If the photo is clear and the text is legible, you can still submit it for review.
        </p>
      )}

      {/* Captures */}
      <div className="grid grid-cols-2 gap-3 mb-4">
        <div className="rounded-xl overflow-hidden bg-[#F4F4F5]" onContextMenu={(e) => e.preventDefault()}>
          <img src={selfie || undefined} alt="Captured selfie" className="vkyc-protected w-full aspect-square object-contain" draggable={false} />
          <button
            onClick={onRetakeSelfie}
            disabled={submitting}
            className="w-full min-h-[44px] text-xs font-semibold text-[#0A0A0A]/70 flex items-center justify-center gap-1.5 hover:text-[#DC2626] disabled:opacity-40"
          >
            <Camera size={14} aria-hidden="true" /> Retake Selfie
          </button>
        </div>
        <div className="rounded-xl overflow-hidden bg-[#F4F4F5]" onContextMenu={(e) => e.preventDefault()}>
          <img src={idPhoto || undefined} alt="Captured ID card" className="vkyc-protected w-full aspect-square object-contain" draggable={false} />
          <button
            onClick={onRescanId}
            disabled={submitting}
            className="w-full min-h-[44px] text-xs font-semibold text-[#0A0A0A]/70 flex items-center justify-center gap-1.5 hover:text-[#DC2626] disabled:opacity-40"
          >
            <RefreshCw size={14} aria-hidden="true" /> Rescan ID
          </button>
        </div>
      </div>

      {error && <p className="mb-3 text-sm text-red-700" role="alert">{error}</p>}
      <button
        onClick={onSubmit}
        disabled={!canSubmit}
        className="w-full min-h-[52px] rounded-xl bg-[#DC2626] text-white font-semibold text-sm tracking-wide flex items-center justify-center gap-2 transition-opacity disabled:opacity-40 hover:opacity-90"
      >
        {submitting ? (
          <><Loader2 size={18} className="animate-spin" aria-hidden="true" /> Submitting…</>
        ) : (
          <><ShieldCheck size={18} aria-hidden="true" /> Confirm &amp; Submit</>
        )}
      </button>
    </motion.div>
  );
}
