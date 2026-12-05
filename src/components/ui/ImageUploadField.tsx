import React, { useRef, useState } from 'react';
import { Image as ImageIcon, Upload, X } from 'lucide-react';
import { ACCEPTED_TYPES, type ImageKind } from '@/lib/media/compress';
import { describeImage, describeProgress, type UploadProgress, type UploadProgressFn } from '@/lib/media/upload';

interface Props {
  kind: ImageKind;
  /** Current image URL ('' for none). */
  value: string;
  onChange: (url: string) => void;
  /** Resizes, re-encodes and uploads; resolves with the stored URL. */
  upload: (file: File, onProgress: UploadProgressFn) => Promise<string>;
  /** Busy state for the surrounding form (disable Save while uploading). */
  onBusyChange?: (busy: boolean) => void;
  onUploaded?: (summary: string) => void;
  onError?: (message: string) => void;
  previewAlt: string;
  /** Default: a photo is cropped from the top, a logo is shown bare (natural aspect, never cropped). */
  previewClassName?: string;
  testId?: string;
}

const COPY: Record<ImageKind, { add: string; replace: string; hint: string }> = {
  photo: {
    add: 'Upload Photo',
    replace: 'Replace Photo',
    hint: 'JPG, PNG, WebP or HEIC. Resized to 1600 px for big screens (about 150 to 450 KB).',
  },
  logo: {
    add: 'Upload Logo',
    replace: 'Replace Logo',
    hint: 'PNG, WebP, SVG or JPG. Transparency is kept; resized to 1024 px.',
  },
};

/**
 * Image picker with preview, progress ("Optimising…", "Uploading 42% of 380 KB") and the result
 * ("1600×1067 · 380 KB"). Used by the players page (photos) and the teams page (logos).
 */
export const ImageUploadField: React.FC<Props> = ({ kind, value, onChange, upload, onBusyChange, onUploaded, onError, previewAlt, previewClassName, testId }) => {
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [summary, setSummary] = useState('');
  const [failure, setFailure] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const busy = progress !== null && progress.stage !== 'done';
  const copy = COPY[kind];

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFailure('');
    setSummary('');
    setProgress({ stage: 'preparing' });
    onBusyChange?.(true);
    try {
      let done = '';
      const url = await upload(file, p => {
        if (p.stage === 'done') done = describeImage(p.image);
        setProgress(p);
      });
      onChange(url);
      setSummary(done);
      onUploaded?.(done);
    } catch (err) {
      const message = (err as Error)?.message || 'Could not upload the image.';
      setFailure(message);
      onError?.(message);
    } finally {
      setProgress(null);
      onBusyChange?.(false);
    }
  };

  const status = busy ? describeProgress(progress) : failure || summary;
  const pct = progress?.stage === 'uploading' && progress.total ? Math.round((progress.loaded / progress.total) * 100) : null;

  return (
    <div className="flex items-center gap-4 p-3 rounded-card-sm bg-surface-2 border border-line" data-testid={testId}>
      {/* A logo previews as it is (no frame, natural aspect ratio inside the 56px box); a photo is cropped. */}
      <div
        className={`w-14 h-14 flex items-center justify-center flex-shrink-0 ${kind === 'logo' && value ? '' : 'rounded-card-sm bg-surface border border-line overflow-hidden'}`}
      >
        {value ? (
          <img src={value} alt={previewAlt} className={previewClassName ?? (kind === 'logo' ? 'block w-auto h-auto max-w-full max-h-full object-contain' : 'w-full h-full object-cover object-top')} />
        ) : (
          <ImageIcon className="w-6 h-6 text-muted" />
        )}
      </div>
      <div className="flex-1 min-w-0 flex flex-wrap items-center gap-2">
        <label className={`tf-btn inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold ${busy ? 'opacity-60 cursor-wait' : 'cursor-pointer'}`}>
          <Upload className="w-3.5 h-3.5" />
          {busy ? (progress?.stage === 'preparing' ? 'Optimising…' : 'Uploading…') : value ? copy.replace : copy.add}
          <input ref={input} type="file" accept={ACCEPTED_TYPES[kind].join(',')} onChange={pick} disabled={busy} className="hidden" />
        </label>
        {value && !busy && (
          <button
            type="button"
            onClick={() => {
              onChange('');
              setSummary('');
            }}
            className="tf-btn tf-btn-quiet inline-flex items-center gap-1 px-2.5 py-2 text-xs cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            Remove
          </button>
        )}
        {pct !== null && (
          <div className="w-full h-1 rounded-full bg-surface overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <div className="h-full bg-accent transition-[width] duration-150" style={{ width: `${pct}%` }} />
          </div>
        )}
        <p className={`w-full text-[11px] tabular-nums ${failure && !busy ? 'text-bad' : 'text-muted'}`} aria-live="polite" data-upload-status>
          {status || copy.hint}
        </p>
      </div>
    </div>
  );
};

export default ImageUploadField;
