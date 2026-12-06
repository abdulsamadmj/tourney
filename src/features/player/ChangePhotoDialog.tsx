/**
 * "Change photo": the one edit a player can make. Take a photo or pick one, drag and zoom it in a
 * square frame, save. The square is cut in the browser (canvas), resized and uploaded to the
 * player-only route (src/lib/matchday/playerApi.ts uploadMyPhoto); nothing else is sent.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, Minus, Plus, RotateCcw } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { uploadMyPhoto, type PhotoChangeResult } from '@/lib/matchday/playerApi';
import { MAX_ZOOM, MIN_ZOOM, centredOffset, clampOffset, cropRect, outputEdge, zoomAround, type Point, type Size } from './crop';

const VIEW = 260;
const ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif';

interface Loaded {
  url: string;
  img: HTMLImageElement;
  size: Size;
}

function loadImage(file: File): Promise<Loaded> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ url, img, size: { w: img.naturalWidth, h: img.naturalHeight } });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That file is not a photo this browser can open. Try a JPG or PNG.'));
    };
    img.src = url;
  });
}

function cropToBlob(l: Loaded, zoom: number, offset: Point): Promise<Blob> {
  const r = cropRect(l.size, VIEW, zoom, offset);
  const edge = outputEdge(r.size);
  const canvas = document.createElement('canvas');
  canvas.width = edge;
  canvas.height = edge;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('This browser cannot crop photos.'));
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(l.img, r.sx, r.sy, r.size, r.size, 0, 0, edge, edge);
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not prepare the photo.'))), 'image/jpeg', 0.9));
}

export const ChangePhotoDialog: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  onSaved: (result: PhotoChangeResult) => void;
  playerName: string;
}> = ({ isOpen, onClose, onSaved, playerName }) => {
  const { success, error } = useToast();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const drag = useRef<{ id: number; x: number; y: number; start: Point } | null>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const libraryInput = useRef<HTMLInputElement>(null);

  const reset = useCallback(() => {
    setLoaded(prev => {
      if (prev) URL.revokeObjectURL(prev.url);
      return null;
    });
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setProblem(null);
    setProgress(0);
  }, []);

  useEffect(() => {
    if (!isOpen) reset();
  }, [isOpen, reset]);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setProblem(null);
    try {
      const l = await loadImage(file);
      setLoaded(prev => {
        if (prev) URL.revokeObjectURL(prev.url);
        return l;
      });
      setZoom(1);
      setOffset(centredOffset(l.size, VIEW, 1));
    } catch (e) {
      setProblem((e as Error).message);
    }
  };

  const setZoomTo = (next: number) => {
    if (!loaded) return;
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    setOffset(o => zoomAround(loaded.size, VIEW, zoom, z, o));
    setZoom(z);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!loaded) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, start: offset };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || !loaded) return;
    setOffset(clampOffset(loaded.size, VIEW, zoom, { x: d.start.x + e.clientX - d.x, y: d.start.y + e.clientY - d.y }));
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (drag.current?.id === e.pointerId) drag.current = null;
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!loaded) return;
    const step = e.shiftKey ? 24 : 8;
    const move: Record<string, Point> = { ArrowLeft: { x: step, y: 0 }, ArrowRight: { x: -step, y: 0 }, ArrowUp: { x: 0, y: step }, ArrowDown: { x: 0, y: -step } };
    if (move[e.key]) {
      e.preventDefault();
      setOffset(o => clampOffset(loaded.size, VIEW, zoom, { x: o.x + move[e.key].x, y: o.y + move[e.key].y }));
    } else if (e.key === '+' || e.key === '=') setZoomTo(zoom + 0.25);
    else if (e.key === '-') setZoomTo(zoom - 0.25);
  };

  const save = async () => {
    if (!loaded || saving) return;
    setSaving(true);
    setProblem(null);
    try {
      const blob = await cropToBlob(loaded, zoom, offset);
      const result = await uploadMyPhoto(blob, setProgress);
      success('Photo updated', 'Your new photo is on your player card.');
      onSaved(result);
      onClose();
    } catch (e) {
      const msg = (e as Error).message || 'Could not save the photo.';
      setProblem(msg);
      error('Could not save the photo', msg);
    } finally {
      setSaving(false);
    }
  };

  const scale = loaded ? (VIEW / Math.min(loaded.size.w, loaded.size.h)) * zoom : 1;

  return (
    <Modal isOpen={isOpen} onClose={saving ? () => undefined : onClose} title="Change photo" description="Your photo is the only thing you can change. Everything else is set by the organiser." maxWidth="sm">
      <div className="flex flex-col items-center gap-4" data-testid="change-photo">
        <input ref={cameraInput} type="file" accept={ACCEPT} capture="user" className="sr-only" tabIndex={-1} aria-hidden onChange={e => void pick(e.target.files?.[0])} data-testid="photo-camera-input" />
        <input ref={libraryInput} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-hidden onChange={e => void pick(e.target.files?.[0])} data-testid="photo-file-input" />

        <div
          className="relative overflow-hidden rounded-card bg-surface-2 border border-line touch-none select-none outline-none focus-visible:outline-2 focus-visible:outline-accent"
          style={{ width: VIEW, height: VIEW, cursor: loaded ? 'grab' : 'default' }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onKeyDown={onKeyDown}
          tabIndex={loaded ? 0 : -1}
          role={loaded ? 'img' : undefined}
          aria-label={loaded ? `Crop frame for ${playerName}'s photo. Drag or use the arrow keys to move, plus and minus to zoom.` : undefined}
          data-testid="photo-crop-frame"
        >
          {loaded ? (
            <>
              <img
                src={loaded.url}
                alt=""
                draggable={false}
                className="absolute left-0 top-0 max-w-none pointer-events-none"
                style={{ width: loaded.size.w * scale, height: loaded.size.h * scale, transform: `translate(${offset.x}px, ${offset.y}px)` }}
              />
              {/* Thirds grid and a soft round guide: where a face usually sits on the card. */}
              <span aria-hidden className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                {Array.from({ length: 9 }, (_, i) => (
                  <span key={i} className="border border-white/15" />
                ))}
              </span>
              <span aria-hidden className="pointer-events-none absolute inset-[12%] rounded-full ring-1 ring-white/40" />
            </>
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
              <Camera className="w-10 h-10 text-muted" aria-hidden />
              <p className="text-sm text-muted">Take a new photo or choose one. You can move and zoom it before saving.</p>
            </div>
          )}
        </div>

        {loaded && (
          <div className="flex w-full items-center gap-3" style={{ maxWidth: VIEW }}>
            <button type="button" className="tf-btn tf-btn-quiet tf-btn-sm !px-2" onClick={() => setZoomTo(zoom - 0.25)} aria-label="Zoom out" disabled={zoom <= MIN_ZOOM}>
              <Minus />
            </button>
            <input
              type="range"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.01}
              value={zoom}
              onChange={e => setZoomTo(Number(e.target.value))}
              className="flex-1 accent-[var(--color-accent,currentColor)]"
              aria-label="Zoom"
              data-testid="photo-zoom"
            />
            <button type="button" className="tf-btn tf-btn-quiet tf-btn-sm !px-2" onClick={() => setZoomTo(zoom + 0.25)} aria-label="Zoom in" disabled={zoom >= MAX_ZOOM}>
              <Plus />
            </button>
            <button
              type="button"
              className="tf-btn tf-btn-quiet tf-btn-sm !px-2"
              onClick={() => {
                setZoom(1);
                setOffset(centredOffset(loaded.size, VIEW, 1));
              }}
              aria-label="Reset the crop"
              title="Reset"
            >
              <RotateCcw />
            </button>
          </div>
        )}

        {problem && (
          <p className="text-sm text-bad text-center" role="alert" data-testid="photo-error">
            {problem}
          </p>
        )}

        <div className="grid w-full grid-cols-2 gap-2">
          <Button type="button" variant="secondary" onClick={() => cameraInput.current?.click()} disabled={saving} data-testid="photo-take">
            <Camera className="w-4 h-4" />
            Take photo
          </Button>
          <Button type="button" variant="secondary" onClick={() => libraryInput.current?.click()} disabled={saving} data-testid="photo-choose">
            <ImagePlus className="w-4 h-4" />
            {loaded ? 'Choose another' : 'Choose photo'}
          </Button>
        </div>
        <div className="flex w-full items-center justify-end gap-2 border-t border-line pt-4">
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="button" variant="primary" onClick={() => void save()} disabled={!loaded} isLoading={saving} data-testid="photo-save">
            {saving && progress > 0 && progress < 1 ? `Uploading ${Math.round(progress * 100)}%` : 'Save photo'}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
