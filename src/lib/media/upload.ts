/**
 * Upload progress shared by the data services (src/lib/cloudflare/dataService.ts,
 * src/lib/supabase/dataService.ts) and the upload UIs (players page, bulk photo upload, team logos).
 */
import { compressImage, formatBytes, type CompressResult, type ImageKind } from './compress';

export type UploadProgress =
  /** Decoding, resizing and re-encoding in the browser. */
  | { stage: 'preparing' }
  /** Sending the prepared file. `loaded` / `total` in bytes (total = image.blob.size). */
  | { stage: 'uploading'; loaded: number; total: number; image: CompressResult }
  | { stage: 'done'; image: CompressResult };

export type UploadProgressFn = (p: UploadProgress) => void;

/** One line for a status cell or button: "Optimising…", "Uploading 42% of 380 KB", "1600×1067 · 380 KB". */
export function describeProgress(p: UploadProgress | null | undefined): string {
  if (!p) return '';
  if (p.stage === 'preparing') return 'Optimising…';
  if (p.stage === 'uploading') {
    const pct = p.total ? Math.min(100, Math.round((p.loaded / p.total) * 100)) : 0;
    return `Uploading ${pct}% of ${formatBytes(p.total)}`;
  }
  return describeImage(p.image);
}

export function describeImage(image: CompressResult): string {
  return `${image.width}×${image.height} · ${formatBytes(image.blob.size)}`;
}

/** Demo store: no server, so the image becomes a small data URL kept in localStorage. */
export async function demoImageUrl(file: File, kind: ImageKind, onProgress?: UploadProgressFn): Promise<string> {
  onProgress?.({ stage: 'preparing' });
  const image = await compressImage(file, kind, undefined, { maxEdge: kind === 'logo' ? 256 : 320, targetBytes: 40 * 1024 });
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read the image.'));
    r.readAsDataURL(image.blob);
  });
  onProgress?.({ stage: 'done', image });
  return url;
}
