import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Loader2, RefreshCw, SwitchCamera, Upload } from 'lucide-react';
import { frameDiff, laplacianVariance } from './faceMath';
import { cameraErrorMessage, openCamera, previewRectToVideo, stopCamera, videoHasFrame } from './camera';
import useCameraPreview from './useCameraPreview';

const MAX_IMAGE_SIDE = 2200;
const MAX_UPLOAD_SIZE = 20 * 1024 * 1024;

function encodeImage(image, { x, y, w, h }) {
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(w, h));
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Image canvas unavailable');
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, x, y, w, h, 0, 0, canvas.width, canvas.height);
  const jpeg = canvas.toDataURL('image/jpeg', 0.92);
  if (!jpeg.startsWith('data:image/jpeg')) throw new Error('Photo could not be encoded');
  return jpeg;
}

async function readPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      image.src = url;
    });
    return encodeImage(image, { x: 0, y: 0, w: image.naturalWidth, h: image.naturalHeight });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function IDScanStep({ onCaptured }) {
  const videoRef = useRef(null);
  const guideRef = useRef(null);
  const fileInput = useRef(null);
  const activeStream = useRef(null);
  const acquisition = useRef(0);
  const captured = useRef(false);
  const uploading = useRef(false);
  const alive = useRef(true);
  const [stream, setStream] = useState(null);
  const [facing, setFacing] = useState('environment');
  const [busy, setBusy] = useState(true);
  const [cameraError, setCameraError] = useState('');
  const [photoError, setPhotoError] = useState('');
  const [hint, setHint] = useState('Fit the entire front of your ID inside the frame');
  const { preview, retry } = useCameraPreview(videoRef, stream);

  const acquire = useCallback(async (mode) => {
    const attempt = ++acquisition.current;
    stopCamera(activeStream.current);
    activeStream.current = null;
    setStream(null);
    setBusy(true);
    setCameraError('');
    setPhotoError('');
    setFacing(mode);
    try {
      const media = await openCamera(mode);
      if (attempt !== acquisition.current || captured.current) {
        stopCamera(media);
        return;
      }
      activeStream.current = media;
      setStream(media);
    } catch (err) {
      if (attempt === acquisition.current) setCameraError(cameraErrorMessage(err));
    } finally {
      if (attempt === acquisition.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    acquire('environment');
    return () => {
      alive.current = false;
      acquisition.current += 1;
      stopCamera(activeStream.current);
      activeStream.current = null;
    };
  }, [acquire]);

  const deliver = useCallback((image) => {
    if (!alive.current || captured.current) return;
    captured.current = true;
    acquisition.current += 1;
    stopCamera(activeStream.current);
    onCaptured(image);
  }, [onCaptured]);

  function capture() {
    const video = videoRef.current;
    const rect = previewRectToVideo(video, guideRef.current, 0.07);
    if (!videoHasFrame(video) || !rect || captured.current || uploading.current) return;
    try {
      deliver(encodeImage(video, rect));
    } catch {
      setPhotoError('Could not capture this frame. Try again or upload a clear photo.');
    }
  }

  async function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || captured.current || uploading.current) return;
    if (file.size > MAX_UPLOAD_SIZE) {
      setPhotoError('Choose a photo smaller than 20 MB.');
      return;
    }
    uploading.current = true;
    setPhotoError('');
    try {
      deliver(await readPhoto(file));
    } catch {
      if (alive.current) setPhotoError('Could not open that image. Try a JPEG or PNG photo.');
    } finally {
      uploading.current = false;
    }
  }

  useEffect(() => {
    if (preview !== 'ready' || !stream) return undefined;
    const sample = document.createElement('canvas');
    sample.width = 160;
    sample.height = 100;
    const context = sample.getContext('2d', { willReadFrequently: true });
    if (!context) return undefined;
    let previousFrame;
    let previousTime = -1;
    const interval = setInterval(() => {
      const video = videoRef.current;
      if (!videoHasFrame(video) || video.paused || document.hidden ||
          captured.current || video.currentTime === previousTime) return;
      const rect = previewRectToVideo(video, guideRef.current);
      if (!rect) return;
      previousTime = video.currentTime;

      try {
        context.drawImage(video, rect.x, rect.y, rect.w, rect.h, 0, 0, sample.width, sample.height);
        const frame = context.getImageData(0, 0, sample.width, sample.height);
        let light = 0;
        let bright = 0;
        for (let index = 0; index < frame.data.length; index += 16) {
          const level = 0.299 * frame.data[index] + 0.587 * frame.data[index + 1] + 0.114 * frame.data[index + 2];
          light += level;
          if (level > 252) bright += 1;
        }
        const samples = frame.data.length / 16;
        const moving = previousFrame && frameDiff(frame, previousFrame) > 9;
        previousFrame = frame;

        if (light / samples < 55) setHint('Move the ID into brighter, even light');
        else if (bright / samples > 0.35) setHint('Tilt the ID slightly to reduce glare');
        else if (moving) setHint('Hold the ID steady inside the frame');
        else if (laplacianVariance(frame) < 95) setHint('Keep the ID flat and wait for the text to look sharp');
        else setHint('Check that all edges and text are visible, then capture');
      } catch {
        setHint('Check that the photo is clear before capturing');
      }
    }, 250);

    return () => clearInterval(interval);
  }, [preview, stream]);

  const ready = Boolean(stream) && preview === 'ready' && !busy;
  const previewError = !busy && (cameraError || preview === 'blocked' || preview === 'ended');

  return (
    <section className="vkyc-capture" aria-label="ID scan">
      <div className="vkyc-preview vkyc-id-preview">
        <video ref={videoRef} autoPlay muted playsInline className="vkyc-video" aria-label="Live ID camera preview" />
        <div ref={guideRef} className="vkyc-id-guide" data-ready={ready} aria-hidden="true" />
        {!ready && (
          <div className="vkyc-preview-message">
            {previewError ? <Camera size={22} aria-hidden="true" /> : <Loader2 size={22} className="animate-spin" aria-hidden="true" />}
            <p>{previewError ? 'ID camera unavailable' : 'Starting ID camera…'}</p>
          </div>
        )}
      </div>

      <div className="vkyc-capture-controls">
        <h2 className="vkyc-heading">Scan the front of your ID</h2>
        <p className="vkyc-guidance" role="status">
          {cameraError || (previewError ? 'Restart the camera or upload an ID photo.' : ready ? hint : 'Use a flat surface and avoid reflections.')}
        </p>
        {photoError && <p className="vkyc-error" role="alert">{photoError}</p>}
        <div className="vkyc-actions">
          {ready && <button type="button" className="vkyc-primary" onClick={capture}><Camera size={18} aria-hidden="true" /> Capture ID</button>}
          {!busy && preview === 'blocked' && <button type="button" onClick={retry}>Start preview</button>}
          {previewError && <button type="button" onClick={() => acquire(facing)}><RefreshCw size={16} aria-hidden="true" /> Restart camera</button>}
          {ready && <button type="button" onClick={() => acquire(facing === 'environment' ? 'user' : 'environment')}><SwitchCamera size={18} aria-hidden="true" /> Switch camera</button>}
          <button type="button" onClick={() => fileInput.current?.click()}><Upload size={17} aria-hidden="true" /> Upload ID photo</button>
        </div>
      </div>

      <input ref={fileInput} type="file" accept="image/*" onChange={upload} className="sr-only" aria-label="Upload a photo of your ID" tabIndex={-1} />
    </section>
  );
}
