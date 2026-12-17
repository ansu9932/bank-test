import { useCallback, useEffect, useRef, useState } from 'react';
import { videoHasFrame } from './camera';

const PREVIEW_TIMEOUT = 10000;

export default function useCameraPreview(videoRef, stream) {
  const [preview, setPreview] = useState('starting');
  const retryRef = useRef(null);
  const retry = useCallback(() => retryRef.current?.(), []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream) return undefined;

    let active = true;
    let timer;
    const track = stream.getVideoTracks()[0];
    const ended = () => {
      clearTimeout(timer);
      if (active) setPreview('ended');
    };

    const startTimer = () => {
      clearTimeout(timer);
      if (active) setPreview('starting');
      timer = setTimeout(() => {
        if (active) setPreview(track?.readyState === 'ended' ? 'ended' : 'blocked');
      }, PREVIEW_TIMEOUT);
    };
    const ready = () => {
      if (!active || !videoHasFrame(video) || video.paused || track?.muted) return;
      clearTimeout(timer);
      setPreview('ready');
    };
    const play = async () => {
      if (track?.readyState === 'ended') return ended();
      startTimer();
      try {
        await video.play();
        ready();
      } catch {
        clearTimeout(timer);
        if (active) setPreview('blocked');
      }
    };

    video.muted = true;
    video.srcObject = stream;
    video.addEventListener('playing', ready);
    video.addEventListener('loadeddata', ready);
    video.addEventListener('waiting', startTimer);
    track?.addEventListener('ended', ended);
    track?.addEventListener('mute', startTimer);
    track?.addEventListener('unmute', ready);
    retryRef.current = play;
    play();

    return () => {
      active = false;
      clearTimeout(timer);
      if (retryRef.current === play) retryRef.current = null;
      video.removeEventListener('playing', ready);
      video.removeEventListener('loadeddata', ready);
      video.removeEventListener('waiting', startTimer);
      track?.removeEventListener('ended', ended);
      track?.removeEventListener('mute', startTimer);
      track?.removeEventListener('unmute', ready);
      if (video.srcObject === stream) {
        video.pause();
        video.srcObject = null;
      }
    };
  }, [videoRef, stream]);

  return { preview: stream ? preview : 'starting', retry };
}
