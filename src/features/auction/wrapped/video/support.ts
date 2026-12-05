/**
 * Synchronous check for the Wrapped viewer's video buttons (kept out of the lazily loaded encoder):
 * true when the browser has WebCodecs' VideoEncoder or MediaRecorder with canvas capture. Which
 * path is used, and whether it gives MP4, is probed when a video is made (encode.ts probeCaps).
 */
export function videoExportAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  const wc = typeof window.VideoEncoder === 'function' && typeof window.VideoFrame === 'function';
  const mr =
    typeof window.MediaRecorder === 'function' &&
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function';
  return wc || mr;
}

/**
 * An AudioContext created and resumed inside the tap that starts a video export (iOS only lets
 * audio start from a gesture, and the export's own code runs after an await). Only the real-time
 * MediaRecorder fallback plays audio; the caller closes the context when the export is done.
 */
export function unlockAudioContext(): AudioContext | null {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    const ctx = new AC();
    void ctx.resume().catch(() => undefined);
    return ctx;
  } catch {
    return null;
  }
}
