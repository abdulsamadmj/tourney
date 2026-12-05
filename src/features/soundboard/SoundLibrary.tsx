import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Pause, Play, Plus, Search, Upload } from 'lucide-react';
import { BACKEND } from '@/lib/backend';
import { searchSounds } from '@/lib/cloudflare/soundboard';
import { DEMO_UPLOAD_MAX_BYTES } from '@/lib/supabase/dataService';
import { formatBytes } from './config';
import { SOUND_MAX_BYTES, type SoundSearchHit } from '@/lib/soundboard/types';

export interface SoundLibraryProps {
  /** Board is full (SOUNDBOARD_MAX_PADS). */
  full: boolean;
  /** Slug of the hit being imported, or 'upload'. */
  busy: string | null;
  previewUrl: string | null;
  onPreview: (url: string) => void;
  onAdd: (hit: SoundSearchHit) => void;
  onUpload: (file: File) => void;
  onError: (title: string, e: unknown) => void;
}

export const DEFAULT_QUERY = 'meme';

/** myinstants search (through the Worker) with previews, plus "upload your own". */
export const SoundLibrary: React.FC<SoundLibraryProps> = ({ full, busy, previewUrl, onPreview, onAdd, onUpload, onError }) => {
  const [q, setQ] = useState(DEFAULT_QUERY);
  const [hits, setHits] = useState<SoundSearchHit[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const reqId = useRef(0);

  const run = useCallback(
    async (query: string, p: number) => {
      const id = ++reqId.current;
      setLoading(true);
      try {
        const res = await searchSounds(query.trim(), p);
        if (id !== reqId.current) return;
        setHits(prev => (p === 1 ? res.results : [...prev, ...res.results.filter(r => !prev.some(x => x.slug === r.slug))]));
        setPage(res.page || p);
        setHasMore(res.hasMore);
        setSearched(query.trim());
      } catch (e) {
        if (id === reqId.current) onError('Search failed', e);
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    },
    [onError],
  );

  // First load: the default query. `run` is stable while the parent's onError is.
  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    void run(DEFAULT_QUERY, 1);
  }, [run]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <form
        className="flex gap-2 border-b border-line p-3"
        onSubmit={e => {
          e.preventDefault();
          void run(q, 1);
        }}
        role="search"
      >
        <input
          className="tf-input min-w-0 flex-1"
          value={q}
          onChange={e => setQ(e.target.value)}
          placeholder="Search myinstants"
          aria-label="Search sounds"
          enterKeyHint="search"
        />
        <button type="submit" className="tf-btn tf-btn-sm !h-[38px]" disabled={loading} aria-label="Search">
          {loading ? <Loader2 className="animate-spin" /> : <Search />}
          <span className="max-sm:hidden">Search</span>
        </button>
      </form>

      <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto max-lg:max-h-[60vh]" aria-label="Search results" data-testid="sound-results">
        {hits.map(hit => {
          const previewing = previewUrl === hit.url;
          const importing = busy === hit.slug;
          return (
            <li key={hit.slug} className="flex items-center gap-2 px-3 py-2">
              <button
                type="button"
                className="tf-btn tf-btn-quiet tf-btn-sm !h-9 !w-9 shrink-0 !px-0"
                onClick={() => onPreview(hit.url)}
                aria-label={previewing ? `Stop ${hit.title}` : `Preview ${hit.title}`}
                title={previewing ? 'Stop' : 'Preview'}
              >
                {previewing ? <Pause /> : <Play />}
              </button>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13.5px] font-semibold leading-tight text-ink">{hit.title}</p>
                <p className="truncate font-mono text-[10.5px] text-muted">{hit.slug}</p>
              </div>
              <button
                type="button"
                className="tf-btn tf-btn-sm shrink-0"
                onClick={() => onAdd(hit)}
                disabled={full || busy !== null}
                title={full ? 'The board is full' : 'Add to the board'}
              >
                {importing ? <Loader2 className="animate-spin" /> : <Plus />}
                Add
              </button>
            </li>
          );
        })}
        {!loading && searched !== null && hits.length === 0 && (
          <li className="px-3 py-8 text-center text-[13px] text-muted">No sounds for “{searched}”.</li>
        )}
        {hasMore && (
          <li className="p-3">
            <button type="button" className="tf-btn tf-btn-quiet tf-btn-sm w-full" disabled={loading} onClick={() => void run(searched ?? q, page + 1)}>
              {loading ? <Loader2 className="animate-spin" /> : null}
              More results
            </button>
          </li>
        )}
      </ul>

      <div className="flex flex-wrap items-center gap-2 border-t border-line p-3">
        <input
          ref={fileRef}
          type="file"
          accept=".mp3,.ogg,.wav,audio/mpeg,audio/ogg,audio/wav"
          className="hidden"
          onChange={e => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) onUpload(f);
          }}
          data-testid="sound-upload-input"
        />
        <button type="button" className="tf-btn tf-btn-sm" onClick={() => fileRef.current?.click()} disabled={full || busy !== null}>
          {busy === 'upload' ? <Loader2 className="animate-spin" /> : <Upload />}
          Upload a file
        </button>
        <span className="font-mono text-[10.5px] text-muted">mp3, ogg or wav · up to {formatBytes(BACKEND === 'demo' ? DEMO_UPLOAD_MAX_BYTES : SOUND_MAX_BYTES)}</span>
        <p className="w-full text-[11px] text-muted">
          {BACKEND === 'demo' ? 'Offline demo: built-in sample sounds stand in for myinstants.' : 'Sounds from myinstants.com are copied to this tournament when you add them.'}
        </p>
      </div>
    </div>
  );
};
