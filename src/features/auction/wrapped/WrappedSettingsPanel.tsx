/**
 * Settings > "Auction Wrapped" (owner / co-admins): the story's music. The theme's built-in loop
 * (Web Audio, no files), the admin's own uploaded track (mp3 / ogg / m4a / wav up to 8 MB, stored
 * in R2 for this tournament), or off. Stored as extra_settings.wrapped (src/lib/tournament/wrappedSettings.ts).
 */
import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Music, Pause, Play, Upload } from 'lucide-react';
import { Button, buttonClass } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { useTournament } from '@/features/tournament/TournamentContext';
import { NotSupported } from '@/lib/tournament/errors';
import { useTheme } from '@/theme/ThemeProvider';
import { WRAPPED_TRACK_MAX_BYTES, wrappedSettingsOf, type WrappedMusic } from '@/lib/tournament/wrappedSettings';
import { WRAPPED_TRACK_ACCEPT, saveWrappedSettings, trackSrc, uploadWrappedTrack, wrappedUploadAvailable } from './music/api';
import type { MusicController } from './music/player';

type Choice = 'builtin' | 'track' | 'off';
const choiceOf = (m: WrappedMusic): Choice => (typeof m === 'object' ? 'track' : m);

export const WrappedSettingsPanel: React.FC<{ index?: string }> = ({ index = '09' }) => {
  const { tournament, settings, syncSettings, path } = useTournament();
  const { experience } = useTheme();
  const { success, error, info } = useToast();
  const stored = wrappedSettingsOf(settings).music;
  const [choice, setChoice] = useState<Choice>(choiceOf(stored));
  const [track, setTrack] = useState<string | null>(typeof stored === 'object' ? stored.url : null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [preview, setPreview] = useState(false);
  const previewRef = useRef<MusicController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setChoice(choiceOf(stored));
    if (typeof stored === 'object') setTrack(stored.url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(stored)]);

  useEffect(() => () => previewRef.current?.dispose(), []);

  const save = async (music: WrappedMusic) => {
    setBusy(true);
    try {
      syncSettings(await saveWrappedSettings(tournament.id, { music }));
      success('Wrapped music saved');
    } catch (e) {
      if (e instanceof NotSupported) info(e.message);
      else error('Could not save the Wrapped music', e instanceof Error ? e.message : String(e));
      setChoice(choiceOf(stored));
    } finally {
      setBusy(false);
    }
  };

  const pick = (c: Choice) => {
    setChoice(c);
    if (c === 'builtin' || c === 'off') void save(c);
    else if (track) void save({ url: track });
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setProgress(0);
    try {
      const up = await uploadWrappedTrack(tournament.id, file, (l, t) => setProgress(t ? l / t : 0));
      setTrack(up.url);
      syncSettings(await saveWrappedSettings(tournament.id, { music: { url: up.url } }));
      success('Track uploaded', 'It plays in the Wrapped story from now on.');
    } catch (e) {
      if (e instanceof NotSupported) info(e.message);
      else error('Could not upload the track', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setProgress(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const togglePreview = async () => {
    if (preview) {
      previewRef.current?.dispose();
      previewRef.current = null;
      setPreview(false);
      return;
    }
    const m = await import('./music/player');
    const c = m.createBuiltinMusic(experience.meta.id);
    if (!c) return;
    previewRef.current = c;
    c.setActive(true);
    setPreview(true);
  };

  const radio = (c: Choice, label: string, sub: string) => (
    <label className={`flex items-start gap-3 rounded-[var(--radius-sm)] border p-3 cursor-pointer ${choice === c ? 'border-accent' : 'border-line'}`}>
      <input type="radio" name="wrapped-music" className="mt-1" checked={choice === c} disabled={busy} onChange={() => pick(c)} />
      <span>
        <span className="block text-sm font-semibold">{label}</span>
        <span className="block text-xs text-muted">{sub}</span>
      </span>
    </label>
  );

  return (
    <section className="tf-panel" data-testid="settings-wrapped">
      <header className="tf-panel-head flex items-center justify-between gap-3">
        <h2 className="font-display text-sm font-bold uppercase tracking-wider">Auction Wrapped</h2>
        <span className="font-mono text-[11px] text-muted">{index}</span>
      </header>
      <div className="p-4 sm:p-5 space-y-3">
        <p className="text-xs text-muted max-w-2xl">
          Music for the Wrapped story. Viewers tap once to start it and can mute it; the saved images stay silent. The story always uses
          this tournament's stage theme.
        </p>
        <div className="grid gap-2 sm:grid-cols-3 max-w-3xl">
          {radio('builtin', 'Built-in music', `A loop made for the ${experience.meta.name ?? 'current'} theme`)}
          {radio('track', 'My own track', 'MP3, Ogg, M4A or WAV, up to 8 MB')}
          {radio('off', 'No music', 'A silent story')}
        </div>

        {choice === 'builtin' && (
          <Button type="button" variant="secondary" size="sm" onClick={togglePreview}>
            {preview ? <Pause size={14} /> : <Play size={14} />}
            {preview ? 'Stop preview' : 'Preview'}
          </Button>
        )}

        {choice === 'track' && (
          <div className="space-y-2 max-w-xl">
            {track && (
              <div className="flex items-center gap-2 text-xs">
                <Music size={14} className="text-muted" />
                <audio controls preload="none" src={trackSrc(track)} className="h-8 w-full max-w-sm" />
              </div>
            )}
            <input ref={fileRef} type="file" accept={WRAPPED_TRACK_ACCEPT} className="hidden" onChange={e => void onFile(e.target.files?.[0])} />
            <Button type="button" size="sm" variant="secondary" disabled={busy || !wrappedUploadAvailable} onClick={() => fileRef.current?.click()}>
              <Upload size={14} />
              {progress !== null ? `Uploading ${Math.round(progress * 100)}%` : track ? 'Replace track' : 'Upload a track'}
            </Button>
            {!wrappedUploadAvailable && <p className="text-xs text-muted">Uploading needs the live server; the offline demo plays the built-in music.</p>}
            <p className="text-xs text-muted">
              Only upload music you have the rights to share: you are responsible for the track (max {WRAPPED_TRACK_MAX_BYTES / 1_000_000} MB).
            </p>
          </div>
        )}

        <Link to={path('/wrapped')} target="_blank" rel="noopener" className={buttonClass('ghost', 'sm')}>
          Open Wrapped
        </Link>
      </div>
    </section>
  );
};

export default WrappedSettingsPanel;
