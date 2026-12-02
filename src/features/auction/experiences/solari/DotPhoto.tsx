import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * The headshot as a dot-matrix panel, baked once into two canvases (amber and grey) so the
 * projector never re-runs mask + filter + blend per frame. Pitch 4px, round dots, grayscale with
 * a contrast lift, amber multiplied in. `grey` cross-fades the amber layer out (unsold).
 */

const PITCH = 4;
const DOT_R = 1.6;
const AMBER = '#FFC20A';

const cache = new Map<string, Promise<HTMLImageElement>>();
function loadImage(src: string): Promise<HTMLImageElement> {
  let p = cache.get(src);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
    cache.set(src, p);
  }
  return p;
}

function draw(canvas: HTMLCanvasElement, img: HTMLImageElement, w: number, h: number, tone: boolean) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // object-fit: cover, focus 50% 18% (faces sit high in portraits)
  const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * s;
  const dh = img.naturalHeight * s;
  const dx = (w - dw) * 0.5;
  const dy = (h - dh) * 0.18;
  ctx.filter = 'grayscale(1) contrast(1.3) brightness(1.08)';
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.filter = 'none';

  // levels: knock the background down so the face is the only bright mass. An elliptical
  // falloff centred on the face (portraits frame the head high), down to ~15% at the edges.
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.translate(w * 0.5, h * 0.4);
  ctx.scale(w * 0.42, h * 0.46);
  const g = ctx.createRadialGradient(0, 0, 0.45, 0, 0, 1);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(1, '#262626');
  ctx.fillStyle = g;
  ctx.fillRect(-3, -3, 6, 6);
  ctx.restore();

  if (tone) {
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = AMBER;
    ctx.fillRect(0, 0, w, h);
  }

  // keep only the dots
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = '#000';
  ctx.beginPath();
  for (let y = PITCH / 2; y < h; y += PITCH) {
    for (let x = PITCH / 2; x < w; x += PITCH) {
      ctx.moveTo(x + DOT_R, y);
      ctx.arc(x, y, DOT_R, 0, Math.PI * 2);
    }
  }
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
}

export const DotPhoto: React.FC<{ src: string; alt: string; grey?: boolean }> = ({ src, alt, grey }) => {
  const box = useRef<HTMLDivElement | null>(null);
  const amber = useRef<HTMLCanvasElement | null>(null);
  const mono = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const read = () => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      setSize(s => (s.w === w && s.h === h ? s : { w, h }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!size.w || !size.h) return;
    let live = true;
    loadImage(src)
      .then(img => {
        if (!live) return;
        if (amber.current) draw(amber.current, img, size.w, size.h, true);
        if (mono.current) draw(mono.current, img, size.w, size.h, false);
        setReady(true);
      })
      .catch(() => setReady(false));
    return () => {
      live = false;
    };
  }, [src, size.w, size.h]);

  return (
    <div ref={box} className="absolute inset-0" role="img" aria-label={alt}>
      <canvas ref={mono} className="absolute inset-0 w-full h-full" style={{ opacity: ready ? 1 : 0 }} />
      <canvas
        ref={amber}
        className="absolute inset-0 w-full h-full sf-photo-tone-c"
        style={{ opacity: ready && !grey ? 1 : 0 }}
      />
    </div>
  );
};
