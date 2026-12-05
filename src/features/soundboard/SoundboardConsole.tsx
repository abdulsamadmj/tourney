import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AudioLines, Gavel, Loader2, Settings2, Square, Volume2 } from 'lucide-react';
import { useTournament } from '@/features/tournament/TournamentContext';
import { useToast } from '@/components/ui/Toast';
import { Modal } from '@/components/ui/Modal';
import { importSound, playPad, saveSoundboard, uploadSound } from '@/lib/cloudflare/soundboard';
import { SOUNDBOARD_MAX_PADS, SOUND_MAX_BYTES, type SoundPad, type SoundSearchHit, type SoundTarget, type SoundboardConfig } from '@/lib/soundboard/types';
import type { TournamentSettings } from '@/types/database.types';
import {
  addPad,
  canAddPad,
  freeHotkeys,
  labelForHit,
  labelFromFileName,
  movePad,
  newPadId,
  padForKey,
  padVolume,
  playsOnConsole,
  removePad,
  sameSoundboard,
  soundboardOf,
  soundboardProblem,
  sourceForHit,
  updatePad,
  uploadTypeOf,
  formatBytes,
} from './config';
import { onPreviewChange, playLocal, stopAllLocal, stopPreview, togglePreview } from './player';
import { PadTile } from './PadTile';
import { PadEditor } from './PadEditor';
import { SoundLibrary } from './SoundLibrary';

const TARGETS: { id: SoundTarget; label: string; short: string; title: string }[] = [
  { id: 'stage', label: 'Big screen', short: 'Screen', title: 'Play on the big screen(s) only' },
  { id: 'console', label: 'This device', short: 'Device', title: 'Play on this device only' },
  { id: 'both', label: 'Both', short: 'Both', title: 'Play on the big screen(s) and this device' },
];
const PLAYING_MS = 1400;
const SETTINGS_SAVE_DELAY_MS = 600;

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : typeof e === 'string' ? e : 'Something went wrong. Try again.');

/**
 * Soundboard console (/t/:slug/admin/soundboard), owner and co-admins. Full screen, opened in its
 * own tab from the auction console's top bar.
 *
 * Play mode: big pads (click, tap or hotkey) -> POST play, so the big screen plays the sound; with
 * the target "This device" or "Both" this device plays it too. Volume and target save at once.
 * Configure mode: a draft of the board (search myinstants, upload, edit, reorder, delete), saved
 * with the settings PATCH `{ soundboard }`.
 */
export const SoundboardConsole: React.FC = () => {
  const { tournament, settings, syncSettings, path } = useTournament();
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const tid = tournament.id;

  const stored = useMemo(() => soundboardOf(settings), [settings]);
  const [saved, setSaved] = useState<SoundboardConfig>(stored);
  useEffect(() => setSaved(stored), [stored]);

  const [draft, setDraft] = useState<SoundboardConfig | null>(null);
  const editing = draft !== null;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<SoundPad | null>(null);
  const [playing, setPlaying] = useState<Record<string, number>>({});
  const [lastSend, setLastSend] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  useEffect(() => onPreviewChange(setPreviewUrl), []);
  useEffect(() => () => {
    stopPreview();
    stopAllLocal();
  }, []);

  const showError = useCallback((title: string, e: unknown) => toastRef.current.error(title, errText(e)), []);

  /** Store a write's answer (settings) and the board it holds. */
  const applySaved = useCallback(
    (res: TournamentSettings | null | undefined, fallback: SoundboardConfig) => {
      if (res && typeof res === 'object' && 'extra_settings' in res) {
        syncSettings(res);
        setSaved(soundboardOf(res));
      } else {
        setSaved(fallback);
      }
    },
    [syncSettings],
  );

  // ---------------------------------------------------------------- volume and target (saved at once)
  const pendingSettings = useRef<number>(0);
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const changeBoardSettings = (patch: Partial<Pick<SoundboardConfig, 'volume' | 'target'>>, delay = 0) => {
    const next = { ...savedRef.current, ...patch };
    setSaved(next);
    savedRef.current = next;
    setDraft(d => (d ? { ...d, ...patch } : d));
    window.clearTimeout(pendingSettings.current);
    pendingSettings.current = window.setTimeout(() => {
      const board = savedRef.current;
      saveSoundboard(tid, board).then(
        res => applySaved(res, board),
        e => showError('Could not save the soundboard', e),
      );
    }, delay);
  };
  useEffect(() => () => window.clearTimeout(pendingSettings.current), []);

  // ---------------------------------------------------------------- play
  const flash = (id: string) => {
    const until = Date.now() + PLAYING_MS;
    setPlaying(p => ({ ...p, [id]: until }));
    window.setTimeout(() => setPlaying(p => (p[id] && p[id] <= Date.now() ? Object.fromEntries(Object.entries(p).filter(([k]) => k !== id)) : p)), PLAYING_MS + 30);
  };

  const press = useCallback(
    (pad: SoundPad) => {
      const board = savedRef.current;
      flash(pad.id);
      if (playsOnConsole(board.target)) {
        void playLocal(pad.url, padVolume(board, pad)).then(ok => {
          if (!ok) toastRef.current.error('This device could not play the sound', 'Check the volume, or tap the pad again.');
        });
      }
      playPad(tid, pad.id).then(
        r => setLastSend(r.broadcast ? `${pad.label} → ${r.sent} screen${r.sent === 1 ? '' : 's'}` : `${pad.label} → this device`),
        e => {
          const status = (e as { status?: number } | null)?.status;
          if (status === 429) toastRef.current.info('Easy on the pads', 'A few presses a second at most.');
          else showError(board.target === 'console' ? 'Press not recorded' : 'Not sent to the big screen', e);
        },
      );
    },
    [tid, showError],
  );

  // Hotkeys (play mode only; never while typing in a field).
  const pressRef = useRef(press);
  pressRef.current = press;
  useEffect(() => {
    if (editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (confirmDelete) return;
      const pad = padForKey(savedRef.current, e);
      if (!pad) return;
      e.preventDefault();
      pressRef.current(pad);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing, confirmDelete]);

  // ---------------------------------------------------------------- configure
  const dirty = draft !== null && !sameSoundboard(draft, saved);
  const board = draft ?? saved;
  const selected = draft?.pads.find(p => p.id === selectedId) ?? null;
  const selectedIndex = selected && draft ? draft.pads.indexOf(selected) : -1;

  const startEditing = () => {
    stopAllLocal();
    setDraft(saved);
    setSelectedId(saved.pads[0]?.id ?? null);
  };

  const save = async (): Promise<boolean> => {
    if (!draft) return true;
    const problem = soundboardProblem(draft);
    if (problem) {
      toast.error('Check the soundboard', problem);
      return false;
    }
    setSaving(true);
    try {
      const res = await saveSoundboard(tid, draft);
      applySaved(res, draft);
      toast.success('Soundboard saved');
      return true;
    } catch (e) {
      showError('Could not save the soundboard', e);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const finishEditing = async () => {
    if (dirty && !(await save())) return;
    stopPreview();
    setDraft(null);
    setSelectedId(null);
  };

  // The latest draft for async handlers (an import may finish after further edits).
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const setDraftNow = (next: SoundboardConfig | null) => {
    draftRef.current = next;
    setDraft(next);
  };

  const addToDraft = (pad: Omit<SoundPad, 'id'>) => {
    const d = draftRef.current;
    if (!d) return;
    const id = newPadId(d);
    setDraftNow(addPad(d, { ...pad, id }));
    setSelectedId(id);
  };

  const addHit = async (hit: SoundSearchHit) => {
    if (!draftRef.current || !canAddPad(draftRef.current)) {
      toast.error('The board is full', `A soundboard holds at most ${SOUNDBOARD_MAX_PADS} pads.`);
      return;
    }
    setBusy(hit.slug);
    try {
      const storedSound = await importSound(tid, hit.url);
      addToDraft({ label: labelForHit(hit), url: storedSound.url, source: sourceForHit(hit), emoji: null });
      toast.info('Pad added', 'Save to keep it.');
    } catch (e) {
      showError('Could not add that sound', e);
    } finally {
      setBusy(null);
    }
  };

  const upload = async (file: File) => {
    if (!draftRef.current || !canAddPad(draftRef.current)) {
      toast.error('The board is full', `A soundboard holds at most ${SOUNDBOARD_MAX_PADS} pads.`);
      return;
    }
    const type = uploadTypeOf(file);
    if (!type) {
      toast.error('Unsupported file', 'Upload an mp3, ogg or wav file.');
      return;
    }
    if (file.size > SOUND_MAX_BYTES) {
      toast.error('File too large', `Sounds are at most ${formatBytes(SOUND_MAX_BYTES)}. Trim the clip and try again.`);
      return;
    }
    setBusy('upload');
    try {
      const storedSound = await uploadSound(tid, file, type);
      addToDraft({ label: labelFromFileName(file.name), url: storedSound.url, source: `upload: ${file.name}`.slice(0, 120), emoji: null });
      toast.info('Pad added', 'Save to keep it.');
    } catch (e) {
      showError('Upload failed', e);
    } finally {
      setBusy(null);
    }
  };

  const volumePct = Math.round(saved.volume * 100);

  return (
    <div className="tf-shell flex h-dvh flex-col overflow-hidden" data-screen="soundboard">
      <header className="flex min-h-[var(--tf-topbar-h)] shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-bg px-3 py-2 sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <AudioLines className="h-5 w-5 shrink-0 text-accent" aria-hidden />
          <h1 className="tf-page-title max-sm:!text-[18px]">Soundboard</h1>
          <span className="hidden truncate text-[13px] text-muted md:inline">{tournament.name}</span>
        </div>

        <div className="flex items-center gap-1" role="group" aria-label="Plays on" data-testid="sound-target">
          {TARGETS.map(t => {
            const on = saved.target === t.id;
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={on}
                title={t.title}
                onClick={() => !on && changeBoardSettings({ target: t.id })}
                className={`tf-btn tf-btn-sm !h-8 !px-2.5 text-[10.5px] ${on ? '' : 'tf-btn-quiet'}`}
              >
                <span aria-hidden className={`inline-block h-1.5 w-1.5 rounded-full ${on ? 'bg-current' : 'border border-current opacity-60'}`} />
                <span className="sm:hidden">{t.short}</span>
                <span className="max-sm:hidden">{t.label}</span>
              </button>
            );
          })}
        </div>

        <label className="flex items-center gap-2" title="Board volume (saved)">
          <Volume2 className="h-4 w-4 shrink-0 text-muted" aria-hidden />
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={volumePct}
            onChange={e => changeBoardSettings({ volume: Number(e.target.value) / 100 }, SETTINGS_SAVE_DELAY_MS)}
            className="w-24 sm:w-28"
            style={{ accentColor: 'var(--accent)' }}
            aria-label="Volume"
          />
          <span className="w-9 font-mono text-[11px] tabular-nums text-muted">{volumePct}%</span>
        </label>

        <div className="ml-auto flex items-center gap-1.5">
          {editing ? (
            <>
              {dirty && (
                <button type="button" className="tf-btn tf-btn-quiet tf-btn-sm" onClick={() => setDraft(saved)} disabled={saving}>
                  Discard
                </button>
              )}
              <button type="button" className="tf-btn tf-btn-sm" onClick={() => void save()} disabled={!dirty || saving} data-testid="soundboard-save">
                {saving && <Loader2 className="animate-spin" />}
                Save
              </button>
              <button type="button" className="tf-btn tf-btn-primary tf-btn-sm" onClick={() => void finishEditing()} disabled={saving}>
                {dirty ? 'Save & play' : 'Done'}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="tf-btn tf-btn-quiet tf-btn-sm !px-2" onClick={stopAllLocal} title="Stop sounds on this device" aria-label="Stop sounds on this device">
                <Square />
              </button>
              <button type="button" className="tf-btn tf-btn-sm" onClick={startEditing} data-testid="soundboard-configure">
                <Settings2 />
                Configure
              </button>
            </>
          )}
          <Link to={path('/admin/auction')} className="tf-btn tf-btn-quiet tf-btn-sm !px-2" title="Auction console" aria-label="Auction console">
            <Gavel />
          </Link>
        </div>
      </header>

      {editing && draft ? (
        <main className="grid min-h-0 flex-1 gap-3 overflow-y-auto p-3 sm:p-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)] lg:overflow-hidden">
          <section className="tf-panel flex flex-col lg:min-h-0 lg:overflow-hidden" aria-label="Pads">
            <header className="tf-panel-head">
              <span>Pads</span>
              <span className="font-mono normal-case tracking-normal">
                {draft.pads.length}/{SOUNDBOARD_MAX_PADS}
                {dirty && <span className="ml-2 text-warn">unsaved</span>}
              </span>
            </header>
            <div className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
              {draft.pads.length === 0 ? (
                <p className="px-4 py-10 text-center text-[13px] text-muted">No pads yet. Add sounds from the library{' '}<span className="lg:hidden">below</span><span className="max-lg:hidden">on the right</span>.</p>
              ) : (
                <div className="grid grid-cols-3 gap-2 p-3 sm:grid-cols-4 xl:grid-cols-6">
                  {draft.pads.map((pad, i) => (
                    <PadTile key={pad.id} pad={pad} index={i} size="edit" selected={pad.id === selectedId} onPress={() => setSelectedId(pad.id)} />
                  ))}
                </div>
              )}
              {selected && (
                <div className="border-t border-line">
                  <PadEditor
                    pad={selected}
                    index={selectedIndex}
                    count={draft.pads.length}
                    hotkeys={freeHotkeys(draft, selected.id)}
                    previewing={previewUrl === selected.url}
                    onChange={patch => setDraft(d => (d ? updatePad(d, selected.id, patch) : d))}
                    onMove={dir => setDraft(d => (d ? movePad(d, selected.id, dir) : d))}
                    onDelete={() => setConfirmDelete(selected)}
                    onPreview={() => togglePreview(selected.url, padVolume(draft, selected))}
                  />
                </div>
              )}
            </div>
          </section>

          <section className="tf-panel flex min-h-[420px] flex-col lg:min-h-0 lg:overflow-hidden" aria-label="Sound library">
            <header className="tf-panel-head">
              <span>Add sounds</span>
              <a href="https://www.myinstants.com/en/search/?name=meme" target="_blank" rel="noopener noreferrer" className="font-mono normal-case tracking-normal">
                myinstants.com
              </a>
            </header>
            <SoundLibrary
              full={!canAddPad(draft)}
              busy={busy}
              previewUrl={previewUrl}
              onPreview={url => togglePreview(url, board.volume)}
              onAdd={hit => void addHit(hit)}
              onUpload={file => void upload(file)}
              onError={showError}
            />
          </section>
        </main>
      ) : (
        <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {saved.pads.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
              <AudioLines className="h-10 w-10 text-muted" aria-hidden />
              <p className="max-w-sm text-[14px] text-muted">No pads yet. Configure the board: search myinstants or upload your own sounds.</p>
              <button type="button" className="tf-btn tf-btn-primary" onClick={startEditing}>
                <Settings2 />
                Configure
              </button>
            </div>
          ) : (
            <div className="grid flex-1 grid-cols-2 content-start gap-2.5 p-3 sm:grid-cols-3 sm:gap-3 sm:p-5 md:grid-cols-4 xl:grid-cols-6" data-testid="pad-grid">
              {saved.pads.map((pad, i) => (
                <PadTile key={pad.id} pad={pad} index={i} playing={Boolean(playing[pad.id])} onPress={() => press(pad)} />
              ))}
            </div>
          )}
          <footer className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-3 py-2 font-mono text-[10.5px] uppercase tracking-widest text-muted sm:px-5">
            <span>
              Plays on <span className="text-ink">{TARGETS.find(t => t.id === saved.target)?.label}</span>
            </span>
            <span className="max-sm:hidden">Keys 1–0, Q–P, A–F play pads</span>
            {lastSend && (
              <span className="ml-auto truncate normal-case tracking-normal" aria-live="polite">
                {lastSend}
              </span>
            )}
          </footer>
        </main>
      )}

      <Modal isOpen={confirmDelete !== null} onClose={() => setConfirmDelete(null)} title="Delete pad" maxWidth="sm">
        <p className="text-[14px] text-ink">
          Delete <strong>{confirmDelete?.label}</strong> from the board? Save afterwards to make it final.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="tf-btn tf-btn-quiet tf-btn-sm" onClick={() => setConfirmDelete(null)}>
            Cancel
          </button>
          <button
            type="button"
            className="tf-btn tf-btn-danger tf-btn-sm"
            data-testid="confirm-delete-pad"
            onClick={() => {
              const pad = confirmDelete;
              setConfirmDelete(null);
              if (!pad) return;
              const d = draftRef.current;
              if (!d) return;
              const i = d.pads.findIndex(p => p.id === pad.id);
              const next = removePad(d, pad.id);
              setDraftNow(next);
              setSelectedId(next.pads[Math.min(i, next.pads.length - 1)]?.id ?? null);
            }}
          >
            Delete
          </button>
        </div>
      </Modal>
    </div>
  );
};

export default SoundboardConsole;
