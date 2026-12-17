// Coordinates for a centered object-fit: cover preview.
export function coverGeometry(frameWidth, frameHeight, viewWidth, viewHeight) {
  const scale = Math.max(viewWidth / frameWidth, viewHeight / frameHeight);
  return {
    scale,
    x: (viewWidth - frameWidth * scale) / 2,
    y: (viewHeight - frameHeight * scale) / 2,
  };
}

export function previewRectToVideo(video, guide, padding = 0) {
  if (!video?.videoWidth || !video.videoHeight || !guide) return null;
  const view = video.getBoundingClientRect();
  const rect = guide.getBoundingClientRect();
  if (!view.width || !view.height || !rect.width || !rect.height) return null;

  const { x, y, scale } = coverGeometry(video.videoWidth, video.videoHeight, view.width, view.height);
  const left = (rect.left - view.left - x - rect.width * padding) / scale;
  const top = (rect.top - view.top - y - rect.height * padding) / scale;
  const right = left + rect.width * (1 + 2 * padding) / scale;
  const bottom = top + rect.height * (1 + 2 * padding) / scale;
  const sx = Math.max(0, Math.floor(left));
  const sy = Math.max(0, Math.floor(top));
  const sw = Math.min(video.videoWidth, Math.ceil(right)) - sx;
  const sh = Math.min(video.videoHeight, Math.ceil(bottom)) - sy;
  return sw > 0 && sh > 0 ? { x: sx, y: sy, w: sw, h: sh } : null;
}

export function videoHasFrame(video) {
  return Boolean(video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0);
}

export function stopCamera(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}

export async function openCamera(facing) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Open this link in Chrome or Safari over HTTPS to use the camera.');
  }
  const video = {
    facingMode: { ideal: facing },
    width: { ideal: facing === 'environment' ? 1920 : 1280 },
    height: { ideal: facing === 'environment' ? 1080 : 720 },
  };
  try {
    return await navigator.mediaDevices.getUserMedia({ video, audio: false });
  } catch (err) {
    if (err.name !== 'OverconstrainedError' && err.name !== 'NotFoundError') throw err;
    return navigator.mediaDevices.getUserMedia({ video: true, audio: false });
  }
}

export function cameraErrorMessage(err) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access is blocked. Allow camera access for this site in your browser, then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No usable camera was found on this device.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The camera could not start. Close other apps using it, then try again.';
    default:
      return err?.message?.startsWith('Open this link') ? err.message : 'The camera is unavailable. Try again.';
  }
}
