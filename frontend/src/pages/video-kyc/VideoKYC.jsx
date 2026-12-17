import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import toast from 'react-hot-toast';
import { Loader2, ShieldCheck, ScanText, Camera, ArrowRight, Lock } from 'lucide-react';
import api from '../../services/api';
import ExpiredLinkPage from '../../components/ExpiredLinkPage';
import useFaceLandmarker from './useFaceLandmarker';
import { readId } from './readId';
import { cameraErrorMessage, openCamera, stopCamera } from './camera';
import StepProgress from './StepProgress';
import ConsentScreen from './ConsentScreen';
import FaceScanStep from './FaceScanStep';
import IDScanStep from './IDScanStep';
import ReviewStep from './ReviewStep';
import SuccessScreen from './SuccessScreen';
import './vkyc.css';

/* ────────────────────────────────────────────────────────────────
   ALISTER BANK · VIDEO KYC (fully on-device biometric flow)
   consent → face positioning → liveness → blink + auto selfie →
   ID scan + OCR → review/edit → submit → success.

   SECURITY NOTE: all liveness/OCR checks here run client-side.
   Production MUST pair this with server-side verification (image
   forensics, document authenticity, selfie↔ID face match) — client
   checks alone cannot stop sophisticated presentation attacks.
   ──────────────────────────────────────────────────────────────── */

const SESSION_TIMEOUT_MS = 5 * 60 * 1000; // wipe captures after 5 min idle

// Camera phases render on dark surfaces; the rest are white.
const DARK_PHASES = new Set(['face', 'id-scan']);

// Map flow phase → StepProgress index (face sub-stages update it live).
const PHASE_STEP = {
  consent: 0,
  face: 1,
  'selfie-review': 3,
  'id-scan': 4,
  extracting: 4,
  review: 5,
  done: 6,
};

// Email/social in-app WebViews frequently block getUserMedia.
function isInAppBrowser() {
  if (typeof navigator === 'undefined') return false;
  return /FBAN|FBAV|Instagram|Line\/|Twitter|Snapchat|WhatsApp|MicroMessenger|; wv\)|GSA\//i.test(navigator.userAgent || '');
}

function dataURLToBlob(dataURL) {
  const [header, base64] = String(dataURL).split(',');
  const mime = header.match(/data:(.*?);base64/)?.[1] || 'image/jpeg';
  const binary = atob(base64 || '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export default function VideoKYC() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token');
  const isProduction = Boolean(token);

  const [linkState, setLinkState] = useState(token ? 'checking' : 'valid');
  const [linkAttempt, setLinkAttempt] = useState(0);
  const [phase, setPhase] = useState('consent');
  const [stepIndex, setStepIndex] = useState(0);
  const [camError, setCamError] = useState('');
  const [starting, setStarting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [ocrEmpty, setOcrEmpty] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [receipt, setReceipt] = useState(null);

  // Captured biometrics live ONLY in memory (never localStorage).
  const [selfie, setSelfie] = useState(null);
  const [idPhoto, setIdPhoto] = useState(null);
  const [details, setDetails] = useState({ fullName: '', dob: '', idNumber: '' });
  const [idType, setIdType] = useState('unknown');
  const [idTypeLabel, setIdTypeLabel] = useState('');

  const streamRef = useRef(null);
  const cameraAttempt = useRef(0);
  const extraction = useRef(null);
  const submitRequest = useRef(null);
  const [stream, setStream] = useState(null);
  const lastActivityRef = useRef(Date.now());
  const { landmarkerRef, status: lmStatus, tryAgain: retryFaceEngine } = useFaceLandmarker(phase === 'face');

  const inApp = isInAppBrowser();
  const [linkCopied, setLinkCopied] = useState(false);

  const goPhase = useCallback((p) => {
    setPhase(p);
    if (PHASE_STEP[p] !== undefined) setStepIndex(PHASE_STEP[p]);
  }, []);

  const stopStream = useCallback(() => {
    cameraAttempt.current += 1;
    stopCamera(streamRef.current);
    streamRef.current = null;
    setStream(null);
  }, []);

  const wipeSession = useCallback((message) => {
    stopStream();
    extraction.current?.abort();
    submitRequest.current?.abort();
    submitRequest.current = null;
    setStarting(false);
    setSubmitting(false);
    setSubmitError('');
    setReceipt(null);
    setSelfie(null);
    setIdPhoto(null);
    setDetails({ fullName: '', dob: '', idNumber: '' });
    setIdType('unknown');
    setIdTypeLabel('');
    setOcrEmpty(false);
    goPhase('consent');
    if (message) toast(message);
  }, [stopStream, goPhase]);

  /* Token interceptor — validate the secure link before the wizard. */
  useEffect(() => {
    if (!token) {
      setLinkState('valid');
      return undefined;
    }
    const controller = new AbortController();
    setLinkState('checking');
    api.get(`/account/verify-video-kyc/${token}`, { signal: controller.signal })
      .then(() => { if (!controller.signal.aborted) setLinkState('valid'); })
      .catch((err) => {
        if (controller.signal.aborted) return;
        const code = err.response?.data?.errorType;
        setLinkState(['INVALID_LINK', 'EXPIRED_LINK'].includes(code) ? 'expired' : 'unavailable');
      });
    return () => controller.abort();
  }, [token, linkAttempt]);

  /* Session inactivity timeout — wipe all captured data (security). */
  useEffect(() => {
    if (phase === 'consent' || phase === 'done') return undefined;
    const bump = () => { lastActivityRef.current = Date.now(); };
    const events = ['pointerdown', 'keydown', 'touchstart'];
    events.forEach((e) => window.addEventListener(e, bump));
    const id = setInterval(() => {
      if (Date.now() - lastActivityRef.current > SESSION_TIMEOUT_MS) {
        wipeSession('Session timed out — your captured data was wiped for security.');
      }
    }, 15000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, bump));
      clearInterval(id);
    };
  }, [phase, wipeSession]);

  /* Stop camera + wipe on unmount. */
  useEffect(() => () => {
    cameraAttempt.current += 1;
    stopCamera(streamRef.current);
    streamRef.current = null;
    extraction.current?.abort();
    submitRequest.current?.abort();
  }, []);

  /* Camera pings keep the activity clock fresh during hands-free steps. */
  useEffect(() => { lastActivityRef.current = Date.now(); }, [phase]);

  const startVerification = useCallback(async () => {
    stopStream();
    const attempt = cameraAttempt.current;
    setCamError('');
    setStarting(true);
    try {
      const media = await openCamera('user');
      if (attempt !== cameraAttempt.current) {
        stopCamera(media);
        return;
      }
      streamRef.current = media;
      setStream(media);
      goPhase('face');
      setStepIndex(1);
    } catch (err) {
      if (attempt === cameraAttempt.current) {
        setCamError(cameraErrorMessage(err));
        goPhase('consent');
      }
    } finally {
      if (attempt === cameraAttempt.current) setStarting(false);
    }
  }, [goPhase, stopStream]);

  const handleSelfie = useCallback((image) => {
    stopStream();
    setSelfie(image);
    setSubmitError('');
    goPhase('selfie-review');
  }, [goPhase, stopStream]);

  const retakeSelfie = useCallback(() => {
    setSelfie(null);
    startVerification();
  }, [startVerification]);

  const handleIdCaptured = useCallback(async (image) => {
    extraction.current?.abort();
    const controller = new AbortController();
    extraction.current = controller;
    setIdPhoto(image);
    setOcrEmpty(false);
    setSubmitError('');
    goPhase('extracting');

    const parsed = await readId(image, controller.signal);
    if (controller.signal.aborted || extraction.current !== controller) return;

    setOcrEmpty(parsed.idType === 'unknown' && !parsed.idNumber);
    setIdType(parsed.idType);
    setIdTypeLabel(parsed.idType !== 'unknown' ? parsed.idTypeLabel : '');
    setDetails({ fullName: parsed.fullName, dob: parsed.dob, idNumber: parsed.idNumber });
    extraction.current = null;
    goPhase('review');
  }, [goPhase]);

  const rescanId = useCallback(() => {
    extraction.current?.abort();
    extraction.current = null;
    setIdPhoto(null);
    setIdType('unknown');
    setIdTypeLabel('');
    setDetails({ fullName: '', dob: '', idNumber: '' });
    setOcrEmpty(false);
    setSubmitError('');
    goPhase('id-scan');
  }, [goPhase]);

  const finishReading = useCallback(() => {
    extraction.current?.abort();
    extraction.current = null;
    setOcrEmpty(true);
    goPhase('review');
  }, [goPhase]);

  const submitKYC = useCallback(async () => {
    if (submitRequest.current || !idPhoto || !selfie) return;

    const controller = new AbortController();
    submitRequest.current = controller;
    setSubmitting(true);
    setSubmitError('');
    try {
      const form = new FormData();
      form.append('document', new File([dataURLToBlob(idPhoto)], `video-kyc-${Date.now()}.jpg`, { type: 'image/jpeg' }));
      form.append('selfie', new File([dataURLToBlob(selfie)], `selfie-${Date.now()}.jpg`, { type: 'image/jpeg' }));
      if (token) form.append('token', token);
      form.append('details', JSON.stringify({ ...details, idType, idTypeLabel }));

      const { data } = await api.post('/account/kyc/upload', form, {
        headers: { 'Content-Type': 'multipart/form-data' }, signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (data?.success && (data.data?.stored || !isProduction)) {
        setReceipt(data.data);
        setSelfie(null);
        setIdPhoto(null);
        toast.success(data.data?.stored ? 'Verification photos submitted.' : 'Practice scan complete.');
        goPhase('done');
      } else if (isProduction && data?.data?.stored === false) {
        setLinkState('expired');
      } else {
        setSubmitError('Upload could not be confirmed. Try again.');
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      const code = err.response?.data?.errorType;
      if (code === 'EXPIRED_LINK' || code === 'INVALID_LINK') setLinkState('expired');
      else setSubmitError(err.response?.data?.message || 'Upload could not be confirmed. Try again.');
    } finally {
      if (submitRequest.current === controller) {
        submitRequest.current = null;
        if (!controller.signal.aborted) setSubmitting(false);
      }
    }
  }, [idPhoto, selfie, token, details, idType, idTypeLabel, isProduction, goPhase]);

  const finish = useCallback(() => navigate('/login', { replace: true }), [navigate]);

  const copyKycLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setLinkCopied(true);
    } catch {
      toast.error('Could not copy this link. Copy the address from your browser.');
    }
  }, []);

  /* ── Render gates ────────────────────────────────────────── */
  if (linkState === 'checking') {
    return (
      <div className="vkyc vkyc-dark min-h-[100dvh] flex flex-col items-center justify-center gap-4">
        <Loader2 size={32} className="animate-spin text-[#DC2626]" aria-hidden="true" />
        <p className="text-sm tracking-widest uppercase text-white/60">Validating secure link…</p>
      </div>
    );
  }
  if (linkState === 'expired') return <ExpiredLinkPage type="video-kyc" />;
  if (linkState === 'unavailable') {
    return (
      <main className="vkyc min-h-[100dvh] bg-white grid place-items-center p-5">
        <div className="max-w-sm text-center space-y-4">
          <h1 className="vkyc-heading text-xl font-semibold">Couldn’t check the verification link</h1>
          <p>Check your connection and try again.</p>
          <button type="button" className="btn-primary" onClick={() => setLinkAttempt((value) => value + 1)}>Try again</button>
        </div>
      </main>
    );
  }

  const dark = DARK_PHASES.has(phase);

  return (
    <div
      className={`vkyc flex flex-col ${dark ? 'vkyc-dark min-h-[100dvh]' : 'bg-white min-h-[100dvh]'}`}
      style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      {inApp && (
        <div className="px-4 py-3 text-center text-[13px] leading-snug bg-[#DC2626] text-white">
          Your camera may be blocked here. Open this page in <strong>Chrome</strong> or <strong>Safari</strong> (not inside the email/app).
          <button onClick={copyKycLink} className="ml-2 underline font-semibold whitespace-nowrap">
            {linkCopied ? 'Link copied' : 'Copy link'}
          </button>
        </div>
      )}

      {/* Header */}
      <header className="shrink-0 flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-[#DC2626] flex items-center justify-center">
            <ShieldCheck size={18} className="text-white" aria-hidden="true" />
          </div>
          <p className={`vkyc-heading font-bold tracking-tight ${dark ? 'text-white' : 'text-[#0A0A0A]'}`}>
            Alister<span className="text-[#DC2626]"> vKYC</span>
          </p>
        </div>
        <span className={`hidden sm:flex items-center gap-1.5 text-[11px] font-medium ${dark ? 'text-white/50' : 'text-[#0A0A0A]/45'}`}>
          <Lock size={12} aria-hidden="true" /> On-device · Secure session
        </span>
      </header>

      {/* Step progress */}
      <div className="shrink-0 pb-3 sm:pb-4">
        <StepProgress current={stepIndex} dark={dark} />
      </div>

      {/* Main */}
      <main className="flex-1 flex flex-col">
        <AnimatePresence mode="wait">
          {phase === 'consent' && (
            <ConsentScreen key="consent" onStart={startVerification} starting={starting} error={camError} />
          )}

          {phase === 'face' && (
            <motion.div key="face" className="flex-1 flex flex-col" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <FaceScanStep
                stream={stream}
                landmarkerRef={landmarkerRef}
                lmStatus={lmStatus}
                onSelfie={handleSelfie}
                onStage={setStepIndex}
                onRetryCamera={startVerification}
                onRetryEngine={retryFaceEngine}
              />
            </motion.div>
          )}

          {phase === 'selfie-review' && (
            <motion.div
              key="selfie-review"
              initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }}
              className="w-full max-w-sm mx-auto px-4 pb-6 text-center"
            >
              <h2 className="vkyc-heading text-2xl font-bold text-[#0A0A0A] mb-1">Selfie captured</h2>
              <p className="text-sm text-[#0A0A0A]/60 mb-5">Make sure your face is clear and well lit.</p>
              <div className="rounded-2xl overflow-hidden bg-[#F4F4F5] mb-5" onContextMenu={(e) => e.preventDefault()}>
                <img src={selfie || undefined} alt="Captured selfie preview" className="vkyc-protected w-full aspect-square object-cover" draggable={false} />
              </div>
              <div className="flex gap-3">
                <button
                  onClick={retakeSelfie}
                  disabled={starting}
                  className="flex-1 min-h-[50px] rounded-xl border-2 border-[#0A0A0A]/15 text-[#0A0A0A] font-semibold text-sm flex items-center justify-center gap-2 hover:border-[#DC2626] hover:text-[#DC2626] transition-colors"
                >
                  <Camera size={16} aria-hidden="true" /> Retake
                </button>
                <button
                  onClick={() => goPhase(idPhoto ? 'review' : 'id-scan')}
                  disabled={starting}
                  className="flex-1 min-h-[50px] rounded-xl bg-[#DC2626] text-white font-semibold text-sm flex items-center justify-center gap-2 hover:opacity-90 transition-opacity"
                >
                  Continue <ArrowRight size={16} aria-hidden="true" />
                </button>
              </div>
            </motion.div>
          )}

          {phase === 'id-scan' && (
            <motion.div key="id-scan" className="flex-1 flex flex-col" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <IDScanStep onCaptured={handleIdCaptured} />
            </motion.div>
          )}

          {phase === 'extracting' && (
            <motion.div
              key="extracting"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              className="flex-1 flex flex-col items-center justify-center gap-4 px-6"
            >
              <div className="relative w-20 h-20 rounded-2xl bg-[#F4F4F5] flex items-center justify-center overflow-hidden">
                <ScanText size={32} className="text-[#DC2626]" aria-hidden="true" />
                <motion.div
                  className="absolute left-0 right-0 h-0.5 bg-[#DC2626]"
                  animate={{ top: ['15%', '85%', '15%'] }}
                  transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
                />
              </div>
              <p aria-live="polite" className="vkyc-heading text-lg font-semibold text-[#0A0A0A]">
                Extracting details…
              </p>
              <p className="text-sm text-[#0A0A0A]/55 text-center max-w-xs leading-relaxed">
                Reading your ID on this device. You can continue to review the photo without waiting for text recognition.
              </p>
              <button type="button" onClick={finishReading} className="min-h-[44px] px-4 rounded-lg border border-[#0A0A0A]/20 text-sm font-semibold">Continue to photo review</button>
            </motion.div>
          )}

          {phase === 'review' && (
            <ReviewStep
              key="review"
              selfie={selfie}
              idPhoto={idPhoto}
              idTypeLabel={idTypeLabel}
              ocrEmpty={ocrEmpty}
              error={submitError}
              onRetakeSelfie={retakeSelfie}
              onRescanId={rescanId}
              onSubmit={submitKYC}
              submitting={submitting || starting}
            />
          )}

          {phase === 'done' && <SuccessScreen key="done" receipt={receipt} onFinish={finish} />}
        </AnimatePresence>
      </main>

      <footer className={`shrink-0 text-center text-xs py-3 px-4 ${dark ? 'text-white/75' : 'text-[#0A0A0A]/65'}`}>
        Camera checks run on your device. Only the photos you submit are uploaded.
      </footer>
    </div>
  );
}
