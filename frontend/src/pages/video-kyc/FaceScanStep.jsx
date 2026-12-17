import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Camera, Eye, Loader2, RefreshCw } from 'lucide-react';
import { faceBox, faceSignature, frameLuminance, poseFromLandmarks, signatureDistance } from './faceMath';
import { previewRectToVideo, videoHasFrame } from './camera';
import useCameraPreview from './useCameraPreview';

const FACE_HOLD_MS = 850;
const POSE_HOLD_MS = 260;
const COUNTDOWN_MS = 3000;
const MIN_LUMA = 45;
const CHALLENGES = {
  left: { label: 'Turn slightly to your left', icon: ArrowLeft, axis: 'yawRatio', direction: 1 },
  right: { label: 'Turn slightly to your right', icon: ArrowRight, axis: 'yawRatio', direction: -1 },
  up: { label: 'Tilt your chin up', icon: ArrowUp, axis: 'pitchRatio', direction: -1 },
  down: { label: 'Tilt your chin down', icon: ArrowDown, axis: 'pitchRatio', direction: 1 },
};

function pickChallenges() {
  const keys = Object.keys(CHALLENGES);
  const first = keys.splice(Math.floor(Math.random() * keys.length), 1)[0];
  return [first, keys[Math.floor(Math.random() * keys.length)]];
}

const INITIAL_GUIDANCE = 'Center your face in the outline';

function poseDelta(pose, neutral) {
  return { yawRatio: pose.yawRatio - neutral.yawRatio, pitchRatio: pose.pitchRatio - neutral.pitchRatio };
}

function nearNeutral(pose) {
  return Math.abs(pose.yawRatio) < 0.065 && Math.abs(pose.pitchRatio) < 0.06;
}

function checkFraming(box, guide, video) {
  const width = box.w * video.videoWidth / guide.w;
  const height = box.h * video.videoHeight / guide.h;
  const x = (box.cx * video.videoWidth - guide.x) / guide.w;
  const y = (box.cy * video.videoHeight - guide.y) / guide.h;
  if (width > 0.94 || height > 1) return 'Move a little farther away';
  if (width < 0.33 || height < 0.45) return 'Move a little closer';
  if (Math.abs(x - 0.5) > 0.17 || Math.abs(y - 0.5) > 0.16) return INITIAL_GUIDANCE;
  return '';
}

export default function FaceScanStep({ stream, landmarkerRef, lmStatus, onSelfie, onStage, onRetryCamera, onRetryEngine }) {
  const videoRef = useRef(null);
  const guideRef = useRef(null);
  const [stage, setStage] = useState('positioning');
  const [hint, setHint] = useState(INITIAL_GUIDANCE);
  const [progress, setProgress] = useState(0);
  const [direction, setDirection] = useState(null);
  const [count, setCount] = useState(3);
  const [error, setError] = useState('');
  const [scanAttempt, setScanAttempt] = useState(0);
  const { preview, retry } = useCameraPreview(videoRef, stream);

  useEffect(() => {
    if (lmStatus !== 'ready' || preview !== 'ready') return undefined;

    const sample = document.createElement('canvas');
    const state = {
      phase: 'positioning', hold: 0, challengeAt: 0, challengeIndex: 0, challenges: [],
      neutral: null, signature: null, missingSince: 0, blinkClosed: false, countdown: 0,
    };
    let frame;
    let previousTime = -1;
    let lastRun = 0;
    let lastLightCheck = 0;
    let luminance = 128;
    let failures = 0;
    let captured = false;
    let previousHint = '';
    let previousProgress = -1;

    function say(message) {
      if (previousHint !== message) { previousHint = message; setHint(message); }
    }
    function showProgress(value) {
      const rounded = Math.round(Math.max(0, Math.min(1, value)) * 20) / 20;
      if (previousProgress !== rounded) { previousProgress = rounded; setProgress(rounded); }
    }
    function phase(next, label, message) {
      state.phase = next;
      state.hold = 0;
      setStage(next);
      onStage(label);
      showProgress(0);
      say(message);
    }
    function reset(message = INITIAL_GUIDANCE) {
      state.neutral = null;
      state.signature = null;
      state.countdown = 0;
      state.missingSince = 0;
      setDirection(null);
      phase('positioning', 1, message);
    }
    function visibilityChanged() {
      if (!document.hidden) reset();
    }

    function capture(video, rect) {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1440 / Math.max(rect.w, rect.h));
      canvas.width = Math.round(rect.w * scale);
      canvas.height = Math.round(rect.h * scale);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Canvas unavailable');
      context.drawImage(video, rect.x, rect.y, rect.w, rect.h, 0, 0, canvas.width, canvas.height);
      const image = canvas.toDataURL('image/jpeg', 0.92);
      if (!image.startsWith('data:image/jpeg')) throw new Error('No selfie decoded');
      captured = true;
      onSelfie(image);
    }

    function assess(now, video, guide, result) {
      if (now - lastLightCheck > 450) {
        lastLightCheck = now;
        luminance = frameLuminance(video, sample, guide);
      }
      const faces = result.faceLandmarks || [];
      if (faces.length > 1) {
        reset('Only one person should be in the frame');
        return;
      }
      if (faces.length !== 1 || luminance < MIN_LUMA) {
        state.hold = 0;
        state.countdown = 0;
        showProgress(0);
        const message = luminance < MIN_LUMA ? 'Face a light source so your face is visible' : INITIAL_GUIDANCE;
        if (!state.missingSince) state.missingSince = now;
        if (state.phase !== 'positioning' && now - state.missingSince > 950) reset(message);
        else say(message);
        return;
      }
      state.missingSince = 0;
      const landmarks = faces[0];
      const box = faceBox(landmarks);
      const framing = checkFraming(box, guide, video);
      const pose = poseFromLandmarks(landmarks);
      const aspect = video.videoWidth / video.videoHeight;

      if (state.phase === 'positioning') {
        if (framing) {
          state.hold = 0;
          showProgress(0);
          say(framing);
          return;
        }
        say('Hold still and look at the camera');
        if (!state.hold) state.hold = now;
        showProgress((now - state.hold) / FACE_HOLD_MS);
        if (now - state.hold < FACE_HOLD_MS) return;

        state.neutral = pose;
        state.signature = faceSignature(landmarks, aspect);
        state.challenges = pickChallenges();
        state.challengeIndex = 0;
        state.challengeAt = now;
        const key = state.challenges[0];
        setDirection(key);
        phase('pose', 2, CHALLENGES[key].label);
        return;
      }

      const delta = poseDelta(pose, state.neutral);
      const neutral = nearNeutral(delta);
      if (neutral && !framing && signatureDistance(state.signature, faceSignature(landmarks, aspect)) > 0.28) {
        reset('Face position changed. Look straight ahead to restart.');
        return;
      }

      if (state.phase === 'pose') {
        const key = state.challenges[state.challengeIndex];
        const task = CHALLENGES[key];
        const relaxed = now - state.challengeAt > 11000;
        const threshold = task.axis === 'yawRatio' ? (relaxed ? 0.075 : 0.11) : (relaxed ? 0.035 : 0.055);
        say(task.label);
        if (delta[task.axis] * task.direction < threshold) {
          state.hold = 0;
          showProgress(0);
          return;
        }
        if (!state.hold) state.hold = now;
        showProgress((now - state.hold) / POSE_HOLD_MS);
        if (now - state.hold >= POSE_HOLD_MS) {
          state.challengeIndex += 1;
          setDirection(null);
          phase('center', state.challengeIndex >= state.challenges.length ? 3 : 2, 'Look straight at the camera');
        }
        return;
      }

      if (!neutral || framing) {
        state.countdown = 0;
        state.blinkClosed = false;
        showProgress(0);
        say(framing || 'Look straight at the camera');
        if (state.phase === 'countdown') phase('blink', 3, framing || 'Look straight at the camera');
        return;
      }

      if (state.phase === 'center') {
        if (state.challengeIndex < state.challenges.length) {
          const key = state.challenges[state.challengeIndex];
          state.challengeAt = now;
          setDirection(key);
          phase('pose', 2, CHALLENGES[key].label);
        } else {
          state.blinkClosed = false;
          phase('blink', 3, 'Blink once, then open your eyes');
        }
        return;
      }

      if (state.phase === 'blink') {
        say('Blink once, then open your eyes');
        const shapes = result.faceBlendshapes?.[0]?.categories || [];
        const left = shapes.find((shape) => shape.categoryName === 'eyeBlinkLeft')?.score ?? 0;
        const right = shapes.find((shape) => shape.categoryName === 'eyeBlinkRight')?.score ?? 0;
        if (left > 0.5 && right > 0.5) state.blinkClosed = true;
        if (state.blinkClosed && left < 0.25 && right < 0.25) {
          state.countdown = now;
          setCount(3);
          phase('countdown', 3, 'Hold still for your selfie');
        }
        return;
      }

      if (!state.countdown) state.countdown = now;
      const elapsed = now - state.countdown;
      if (elapsed >= COUNTDOWN_MS) {
        capture(video, previewRectToVideo(video, guideRef.current, 0.08) || guide);
      } else {
        setCount(Math.ceil((COUNTDOWN_MS - elapsed) / 1000));
        showProgress(elapsed / COUNTDOWN_MS);
        say('Hold still for your selfie');
      }
    }

    function scan(now) {
      const video = videoRef.current;
      frame = requestAnimationFrame(scan);
      if (captured || document.hidden || !videoHasFrame(video) || video.paused ||
          video.currentTime === previousTime || now - lastRun < 75) return;
      const engine = landmarkerRef.current;
      const guide = previewRectToVideo(video, guideRef.current);
      if (!engine || !guide) return;
      previousTime = video.currentTime;
      lastRun = now;
      try {
        assess(now, video, guide, engine.detectForVideo(video, now));
        failures = 0;
      } catch {
        failures += 1;
        if (failures >= 3) {
          cancelAnimationFrame(frame);
          setError('Face detection stopped. Restart the scan to try again.');
        }
      }
    }

    reset();
    document.addEventListener('visibilitychange', visibilityChanged);
    frame = requestAnimationFrame(scan);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', visibilityChanged);
    };
  }, [landmarkerRef, lmStatus, onSelfie, onStage, preview, scanAttempt]);

  const Direction = direction ? CHALLENGES[direction].icon : stage === 'blink' ? Eye : null;
  const cameraError = preview === 'blocked' || preview === 'ended';
  const engineError = lmStatus === 'error' || error;
  const ready = preview === 'ready' && lmStatus === 'ready' && !error;

  return (
    <section className="vkyc-capture" aria-label="Face scan">
      <div className="vkyc-preview">
        <video ref={videoRef} autoPlay muted playsInline className="vkyc-video vkyc-video-mirror" aria-label="Live selfie preview" />
        <div ref={guideRef} className="vkyc-face-guide" data-ready={ready} aria-hidden="true">
          {stage === 'countdown' && ready && <span className="vkyc-count">{count}</span>}
        </div>
        {preview !== 'ready' && (
          <div className="vkyc-preview-message">
            {cameraError ? <Camera size={22} aria-hidden="true" /> : <Loader2 size={22} className="animate-spin" aria-hidden="true" />}
            <p>{cameraError ? 'Camera preview unavailable' : 'Starting camera preview…'}</p>
          </div>
        )}
      </div>

      <div className="vkyc-capture-controls">
        <progress className="vkyc-progress" value={ready ? progress : 0} max="1" aria-label="Face scan progress" />
        <p className="vkyc-guidance" role="status">
          {Direction && ready && <Direction size={21} aria-hidden="true" />}
          {cameraError ? 'Try starting the preview again, or restart the camera.'
            : engineError ? (error || 'Face detection could not load. Retry when your connection is available.')
            : ready ? hint : 'Preparing your face scan…'}
        </p>
        {(cameraError || engineError) && (
          <div className="vkyc-actions">
            {preview === 'blocked' && <button type="button" onClick={retry}>Start preview</button>}
            {cameraError && <button type="button" onClick={onRetryCamera}><RefreshCw size={16} aria-hidden="true" /> Restart camera</button>}
            {engineError && <button type="button" onClick={() => {
              setError('');
              onRetryEngine();
            }}><RefreshCw size={16} aria-hidden="true" /> Retry face scan</button>}
          </div>
        )}
        {ready && <button type="button" className="vkyc-text-button" onClick={() => setScanAttempt((n) => n + 1)}>Restart face checks</button>}
      </div>
    </section>
  );
}
