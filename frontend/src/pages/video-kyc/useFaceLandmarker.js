import { useCallback, useEffect, useRef, useState } from 'react';

const WASM_BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

const LOAD_TIMEOUT = 20000;

export default function useFaceLandmarker(enabled) {
  const landmarkerRef = useRef(null);
  const [status, setStatus] = useState('idle');
  const [attempt, setAttempt] = useState(0);
  const tryAgain = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    if (!enabled) return undefined;

    let abandoned = false;
    setStatus('loading');
    const timer = setTimeout(() => {
      abandoned = true;
      setStatus('error');
    }, LOAD_TIMEOUT);

    (async () => {
      try {
        const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
        if (abandoned) return;
        const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);
        if (abandoned) return;
        const options = {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: 'CPU' },
          runningMode: 'VIDEO',
          numFaces: 2,
          outputFaceBlendshapes: true,
        };
        // CPU inference avoids depending on a live WebGL context on mobile.
        const engine = await FaceLandmarker.createFromOptions(fileset, options);
        if (abandoned) {
          engine.close();
          return;
        }
        landmarkerRef.current = engine;
        setStatus('ready');
      } catch {
        if (!abandoned) setStatus('error');
      } finally {
        clearTimeout(timer);
      }
    })();

    return () => {
      abandoned = true;
      clearTimeout(timer);
      landmarkerRef.current?.close();
      landmarkerRef.current = null;
    };
  }, [enabled, attempt]);

  return { landmarkerRef, status, tryAgain };
}
