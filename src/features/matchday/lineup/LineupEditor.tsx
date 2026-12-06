import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Armchair, Check, Copy, Eraser, Loader2, LogOut, RotateCcw, Shield, Sparkles, Undo2, X } from 'lucide-react';
import type { Lineup, LineupInput } from '@/lib/matchday/contract';
import { LINEUP_SHAPE_MAX, lineupForSquad, lineupKey } from '@/lib/matchday/lineup';
import {
  EMPTY_LINEUP,
  autoFill,
  freeSpot,
  fromView,
  placeAt,
  setCaptain,
  starterAt,
  swapPlayers,
  toBench,
  toSquad,
  toView,
  zoneOf,
  type EditorLineup,
  type SquadEntry,
  type Zone,
} from './editorModel';
import { PitchMarkings, PlayerFace, shortName, teamPaint, tokenSize, useBoxSize, type PitchPlayer } from './pitchParts';

export type EditorPlayer = SquadEntry & PitchPlayer;

export interface LineupEditorProps {
  /** The team's squad (any order). */
  squad: EditorPlayer[];
  /** players_on_field: the most starters. */
  onField: number;
  teamColor?: string | null;
  /** The lineup as saved on the server (null: none yet). Reloads replace the edit when nothing is unsaved. */
  saved: Lineup | null;
  /** Nothing can be changed (the match is over for a captain). */
  readOnly?: boolean;
  /** Banner over the editor (locked, live...). */
  notice?: React.ReactNode;
  onSave: (input: LineupInput) => Promise<Lineup>;
  /** The lineup to copy from an earlier match (null: none). */
  loadPrevious?: () => Promise<LineupInput | null>;
  /** Called with a message after a failed action. */
  onError?: (title: string, message: string) => void;
  onSaved?: () => void;
  /** Told whenever the edit starts or stops differing from the saved lineup. */
  onDirtyChange?: (dirty: boolean) => void;
}

type DropZone = Zone | null;

interface Press {
  id: string;
  from: Zone;
  pointerId: number;
  sx: number;
  sy: number;
  started: boolean;
}

interface Drag {
  id: string;
  x: number;
  y: number;
  over: DropZone;
}

const DRAG_START_PX = 6;
const HISTORY_MAX = 40;

function fromSaved(saved: Lineup | null, squadIds: string[]): EditorLineup {
  if (!saved) return EMPTY_LINEUP;
  const l = lineupForSquad(saved, squadIds);
  return { starters: l.starters, bench: l.bench, captain_player_id: l.captain_player_id, shape: l.shape ?? null };
}

/**
 * The captain's lineup editor: drag players from the squad onto the pitch anywhere (mouse, pen or
 * touch), drag them around freely, drag them back to the bench or out; or tap a player and then
 * tap the pitch / bench / squad. Tapping two players swaps them, dropping on a player swaps too.
 * No position rules at all. Captain armband, optional shape label, "Use my squad", copy from the
 * last match, clear, undo, save with saved / unsaved state.
 */
export const LineupEditor: React.FC<LineupEditorProps> = ({ squad, onField, teamColor, saved, readOnly = false, notice, onSave, loadPrevious, onError, onSaved, onDirtyChange }) => {
  const reduce = useReducedMotion();
  const squadIds = useMemo(() => squad.map(p => p.player_id), [squad]);
  const byId = useMemo(() => new Map(squad.map(p => [p.player_id, p])), [squad]);
  const savedKey = useMemo(() => lineupKey(fromSaved(saved, squadIds)), [saved, squadIds]);

  const [lineup, setLineup] = useState<EditorLineup>(() => fromSaved(saved, squadIds));
  const [history, setHistory] = useState<EditorLineup[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [dropped, setDropped] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<'copy' | null>(null);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const [justSaved, setJustSaved] = useState(false);

  const dirty = lineupKey(lineup) !== savedKey;
  const full = lineup.starters.length >= onField;

  // Refs for the window pointer handlers.
  const lineupRef = useRef(lineup);
  lineupRef.current = lineup;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const press = useRef<Press | null>(null);
  const suppressClick = useRef(false);
  const pointer = useRef({ x: 0, y: 0 });
  const pitchRef = useRef<HTMLDivElement>(null);
  const benchRef = useRef<HTMLDivElement>(null);
  const squadRef = useRef<HTMLDivElement>(null);
  const box = useBoxSize(pitchRef);
  const tok = tokenSize(box.width, Math.max(lineup.starters.length, Math.min(onField, 7)), 'page');
  const tokRef = useRef(tok);
  tokRef.current = tok;

  // A newer saved lineup (another device, the referee) replaces the edit when nothing is unsaved.
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => {
    if (!dirtyRef.current) setLineup(fromSaved(saved, squadIds));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // Leaving with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const say = useCallback((text: string) => setToast({ id: Date.now(), text }), []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const apply = useCallback((next: EditorLineup) => {
    const prev = lineupRef.current;
    if (lineupKey(prev) === lineupKey(next)) return;
    setHistory(h => [...h.slice(-(HISTORY_MAX - 1)), prev]);
    setLineup(next);
    setJustSaved(false);
  }, []);

  const undo = () => {
    if (!history.length) return;
    setLineup(history[history.length - 1]);
    setHistory(history.slice(0, -1));
    setSelected(null);
  };

  /* ---------------------------------------------------------------- moves */

  const zoneAt = useCallback((x: number, y: number): DropZone => {
    const inside = (el: HTMLElement | null) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    if (inside(pitchRef.current)) return 'pitch';
    if (inside(benchRef.current)) return 'bench';
    if (inside(squadRef.current)) return 'squad';
    return null;
  }, []);

  const putOnPitch = useCallback(
    (id: string, clientX: number, clientY: number, how: 'drop' | 'tap' = 'drop'): boolean => {
      const el = pitchRef.current;
      if (!el) return false;
      const r = el.getBoundingClientRect();
      const px = clientX - r.left;
      const py = clientY - r.top;
      const l = lineupRef.current;
      const target = starterAt(l, px, py, r, tokRef.current * 0.55, id);
      if (target) {
        apply(swapPlayers(l, id, target));
        return true;
      }
      if (zoneOf(l, id) !== 'pitch' && l.starters.length >= onField) {
        say(`The pitch is full (${onField}). ${how === 'tap' ? 'Tap' : 'Drop on'} a player to swap.`);
        return false;
      }
      const p = fromView(px / r.width, py / r.height);
      apply(placeAt(l, id, p.x, p.y));
      return true;
    },
    [apply, onField, say],
  );

  const moveTo = useCallback(
    (id: string, zone: Zone) => {
      const l = lineupRef.current;
      if (zone === 'bench') apply(toBench(l, id));
      else if (zone === 'squad') apply(toSquad(l, id));
      else {
        if (zoneOf(l, id) === 'pitch') return;
        if (l.starters.length >= onField) {
          say(`The pitch is full (${onField}). Tap a player on it to swap.`);
          return;
        }
        const s = freeSpot(l);
        apply(placeAt(l, id, s.x, s.y));
      }
    },
    [apply, onField, say],
  );

  const tapPlayer = useCallback(
    (id: string) => {
      if (readOnly) return;
      const sel = selectedRef.current;
      if (!sel) return setSelected(id);
      if (sel === id) return setSelected(null);
      const l = lineupRef.current;
      const zs = zoneOf(l, sel);
      const zt = zoneOf(l, id);
      if (zs === zt && zs !== 'pitch') return setSelected(id);
      apply(swapPlayers(l, sel, id));
      setSelected(null);
    },
    [apply, readOnly],
  );

  /* ---------------------------------------------------------------- pointer drag */

  useEffect(() => {
    let raf = 0;
    const scroll = () => {
      const p = press.current;
      if (!p?.started) return;
      const y = pointer.current.y;
      const edge = 72;
      const dy = y < edge ? -Math.ceil((edge - y) / 6) : y > window.innerHeight - edge ? Math.ceil((y - (window.innerHeight - edge)) / 6) : 0;
      if (dy) window.scrollBy(0, dy);
      raf = requestAnimationFrame(scroll);
    };
    const move = (e: PointerEvent) => {
      const p = press.current;
      if (!p || e.pointerId !== p.pointerId) return;
      pointer.current = { x: e.clientX, y: e.clientY };
      if (!p.started) {
        if (Math.hypot(e.clientX - p.sx, e.clientY - p.sy) < DRAG_START_PX) return;
        p.started = true;
        setSelected(null);
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(scroll);
      }
      e.preventDefault();
      setDrag({ id: p.id, x: e.clientX, y: e.clientY, over: zoneAt(e.clientX, e.clientY) });
    };
    const up = (e: PointerEvent) => {
      const p = press.current;
      if (!p || e.pointerId !== p.pointerId) return;
      press.current = null;
      cancelAnimationFrame(raf);
      if (!p.started) {
        tapPlayer(p.id);
        suppressClick.current = true;
        setTimeout(() => (suppressClick.current = false), 0);
        return;
      }
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 0);
      setDrag(null);
      const zone = zoneAt(e.clientX, e.clientY);
      if (zone === 'pitch') {
        if (putOnPitch(p.id, e.clientX, e.clientY)) {
          setDropped(p.id);
          setTimeout(() => setDropped(d => (d === p.id ? null : d)), 60);
        }
      } else if (zone && zone !== p.from) moveTo(p.id, zone);
    };
    const cancel = (e: PointerEvent) => {
      const p = press.current;
      if (!p || e.pointerId !== p.pointerId) return;
      press.current = null;
      cancelAnimationFrame(raf);
      setDrag(null);
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
    };
  }, [moveTo, putOnPitch, tapPlayer, zoneAt]);

  const startPress = (e: React.PointerEvent, id: string) => {
    if (readOnly || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.stopPropagation();
    press.current = { id, from: zoneOf(lineupRef.current, id), pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, started: false };
    pointer.current = { x: e.clientX, y: e.clientY };
  };

  const tokenProps = (id: string) => ({
    'data-token': id,
    onPointerDown: (e: React.PointerEvent) => startPress(e, id),
    // Keyboard activation (Enter / Space) arrives as a click with detail 0.
    onClick: (e: React.MouseEvent) => {
      if (e.detail === 0) tapPlayer(id);
    },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });

  /* ---------------------------------------------------------------- taps on zones */

  const onZoneClick = (zone: Zone) => (e: React.MouseEvent) => {
    if (readOnly || suppressClick.current) return;
    if ((e.target as HTMLElement).closest('[data-token]')) return;
    const sel = selectedRef.current;
    if (!sel) return;
    if (zone === 'pitch') {
      if (putOnPitch(sel, e.clientX, e.clientY, 'tap')) setSelected(null);
    } else {
      moveTo(sel, zone);
      setSelected(null);
    }
  };

  /* ---------------------------------------------------------------- toolbar */

  const useSquad = () => {
    apply(autoFill(squad, onField));
    setSelected(null);
    say('Placed in a default shape. Move anyone anywhere.');
  };

  const copyLast = async () => {
    if (!loadPrevious) return;
    setBusy('copy');
    try {
      const prev = await loadPrevious();
      if (!prev) say('No earlier lineup to copy.');
      else {
        const l = lineupForSquad(prev, squadIds);
        const starters = l.starters.slice(0, onField);
        apply({ starters, bench: [...l.bench, ...l.starters.slice(onField).map(s => s.player_id)], captain_player_id: l.captain_player_id, shape: l.shape ?? null });
        say('Copied your last lineup.');
      }
    } catch (e) {
      onError?.('Could not copy', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const clear = () => {
    apply({ ...EMPTY_LINEUP });
    setSelected(null);
  };

  const discard = () => {
    apply(fromSaved(saved, squadIds));
    setSelected(null);
  };

  const save = async () => {
    if (saving || readOnly) return;
    setSaving(true);
    try {
      const out = await onSave({ ...lineup, shape: lineup.shape?.trim() || null });
      const next = fromSaved(out, squadIds);
      setLineup(next);
      setJustSaved(true);
      onSaved?.();
    } catch (e) {
      onError?.('Lineup not saved', e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  // Ctrl/Cmd+S saves, Escape deselects.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (dirtyRef.current) void save();
      } else if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  /* ---------------------------------------------------------------- render */

  const inLineup = new Set([...lineup.starters.map(s => s.player_id), ...lineup.bench]);
  const rest = squad.filter(p => !inLineup.has(p.player_id)).sort((a, b) => a.name.localeCompare(b.name));
  const sel = selected ? byId.get(selected) : null;
  const selZone = selected ? zoneOf(lineup, selected) : null;
  const dragging = drag?.id ?? null;
  const countTone = lineup.starters.length === onField ? 'full' : lineup.starters.length > 0 ? 'part' : 'none';

  const trayToken = (id: string) => {
    const p = byId.get(id);
    if (!p) return null;
    return (
      <button
        key={id}
        type="button"
        className="lue-tray-tok"
        data-selected={selected === id ? '' : undefined}
        data-dragging={dragging === id ? '' : undefined}
        aria-pressed={selected === id}
        aria-label={`${p.name}${lineup.captain_player_id === id ? ', captain' : ''}`}
        disabled={readOnly}
        {...tokenProps(id)}
      >
        <PlayerFace player={p} captain={lineup.captain_player_id === id} />
        <span className="lue-tray-name">{shortName(p)}</span>
      </button>
    );
  };

  return (
    <div className="lu-root lue" style={teamPaint(teamColor)} data-readonly={readOnly ? '' : undefined} data-dragging={drag ? '' : undefined}>
      {notice}

      <div className="lue-toolbar">
        <div className="lue-count" data-tone={countTone} aria-live="polite" data-testid="lineup-count">
          <b>{lineup.starters.length}</b>
          <span>/ {onField}</span>
          <em>on the pitch</em>
        </div>
        {!readOnly && (
          <div className="lue-actions">
            <button type="button" className="tf-btn tf-btn-sm" onClick={useSquad} disabled={!squad.length} data-testid="lineup-autofill" aria-label="Use my squad" title="Use my squad">
              <Sparkles /> <span>Use my squad</span>
            </button>
            {loadPrevious && (
              <button type="button" className="tf-btn tf-btn-sm" onClick={copyLast} disabled={busy === 'copy'} data-testid="lineup-copy" aria-label="Copy last match" title="Copy last match">
                {busy === 'copy' ? <Loader2 className="animate-spin" /> : <Copy />} <span>Copy last match</span>
              </button>
            )}
            <button type="button" className="tf-btn tf-btn-sm tf-btn-quiet" onClick={clear} disabled={!inLineup.size && !lineup.shape} data-testid="lineup-clear" aria-label="Clear" title="Clear">
              <Eraser /> <span>Clear</span>
            </button>
            <button type="button" className="tf-btn tf-btn-sm tf-btn-quiet" onClick={undo} disabled={!history.length} aria-label="Undo" title="Undo">
              <Undo2 />
            </button>
          </div>
        )}
      </div>

      <div className="lue-grid">
        <div className="lue-pitch-col">
          <div
            ref={pitchRef}
            className="lu-pitch lue-pitch"
            data-over={drag?.over === 'pitch' ? '' : undefined}
            data-armed={sel ? '' : undefined}
            style={{ '--tok': `${tok}px` } as React.CSSProperties}
            onClick={onZoneClick('pitch')}
            role="group"
            aria-label={`Pitch: ${lineup.starters.length} of ${onField} placed`}
            data-testid="lineup-editor-pitch"
          >
            <PitchMarkings />
            {lineup.shape && <span className="lu-shape">{lineup.shape}</span>}
            {!lineup.starters.length && !drag && (
              <div className="lu-empty lue-hint">{readOnly ? 'No starters' : sel ? 'Tap anywhere to place' : 'Drag players here, or tap a player and then the pitch'}</div>
            )}
            {lineup.starters.map(s => {
              const p = byId.get(s.player_id);
              if (!p) return null;
              const v = toView(s.x, s.y);
              const pos = { left: `${(v.left * 100).toFixed(3)}%`, top: `${(v.top * 100).toFixed(3)}%` };
              const instant = reduce || dropped === s.player_id;
              return (
                <motion.div
                  key={s.player_id}
                  className="lu-tok lue-tok"
                  style={pos}
                  initial={instant ? false : { opacity: 0, scale: 0.5 }}
                  animate={{ ...pos, opacity: dragging === s.player_id ? 0.28 : 1, scale: 1 }}
                  transition={instant ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 30 }}
                  data-selected={selected === s.player_id ? '' : undefined}
                >
                  <button
                    type="button"
                    className="lu-tok-in lue-tok-btn"
                    aria-pressed={selected === s.player_id}
                    aria-label={`${p.name} on the pitch${lineup.captain_player_id === s.player_id ? ', captain' : ''}`}
                    disabled={readOnly}
                    {...tokenProps(s.player_id)}
                  >
                    <PlayerFace player={p} captain={lineup.captain_player_id === s.player_id} />
                    <span className="lu-name">{shortName(p)}</span>
                  </button>
                </motion.div>
              );
            })}
          </div>
        </div>

        <div className="lue-side">
          <section
            ref={benchRef}
            className="lue-zone"
            data-zone="bench"
            data-over={drag?.over === 'bench' ? '' : undefined}
            data-armed={sel && selZone !== 'bench' ? '' : undefined}
            onClick={onZoneClick('bench')}
            aria-label="Bench"
            data-testid="lineup-bench"
          >
            <header>
              <Armchair /> Bench <span className="lue-n">{lineup.bench.length}</span>
              {sel && selZone !== 'bench' && <em>Tap here to bench {shortName(sel)}</em>}
            </header>
            <div className="lue-list">{lineup.bench.length ? lineup.bench.map(trayToken) : <p className="lue-none">Substitutes go here.</p>}</div>
          </section>
          <section
            ref={squadRef}
            className="lue-zone"
            data-zone="squad"
            data-over={drag?.over === 'squad' ? '' : undefined}
            data-armed={sel && selZone !== 'squad' ? '' : undefined}
            onClick={onZoneClick('squad')}
            aria-label="Squad, not in the lineup"
            data-testid="lineup-squad"
          >
            <header>
              <Shield /> Squad <span className="lue-n">{rest.length}</span>
              {sel && selZone !== 'squad' && <em>Tap here to leave {shortName(sel)} out</em>}
            </header>
            <div className="lue-list">{rest.length ? rest.map(p => trayToken(p.player_id)) : <p className="lue-none">Everyone is in the lineup.</p>}</div>
          </section>
          <label className="lue-shape">
            <span>Shape label (optional)</span>
            <input
              className="tf-input"
              value={lineup.shape ?? ''}
              maxLength={LINEUP_SHAPE_MAX}
              placeholder="e.g. 2-3-1"
              disabled={readOnly}
              onChange={e => {
                const v = e.target.value;
                setLineup(l => ({ ...l, shape: v || null }));
                setJustSaved(false);
              }}
              data-testid="lineup-shape"
            />
          </label>
          {!readOnly && (
            <p className="lue-tip">
              Put anyone anywhere: there are no positions. Drop a player on another to swap them. Tap a player to make them captain.
            </p>
          )}
        </div>
      </div>

      <div className="lue-dock">
        <AnimatePresence initial={false}>
          {toast && (
            <motion.div key={toast.id} className="lue-toast" role="status" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }}>
              {toast.text}
            </motion.div>
          )}
        </AnimatePresence>
        <AnimatePresence initial={false}>
          {sel && !readOnly && (
            <motion.div
              key="sel"
              className="lue-selbar"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10, transition: { duration: 0.12 } }}
              data-testid="lineup-selection"
            >
              <PlayerFace player={sel} captain={lineup.captain_player_id === sel.player_id} className="lue-sel-face" />
              <div className="lue-sel-text">
                <b>{sel.name}</b>
                <span>{selZone === 'pitch' ? 'Tap the pitch to move, or a player to swap' : 'Tap the pitch to place, or a player to swap'}</span>
              </div>
              <div className="lue-sel-actions">
                <button
                  type="button"
                  className="tf-btn tf-btn-sm"
                  data-on={lineup.captain_player_id === sel.player_id ? '' : undefined}
                  disabled={selZone === 'squad'}
                  onClick={() => apply(setCaptain(lineup, sel.player_id))}
                  title={selZone === 'squad' ? 'Put them in the lineup first' : 'Captain'}
                  data-testid="lineup-make-captain"
                >
                  <span className="lue-c">C</span> <span>{lineup.captain_player_id === sel.player_id ? 'Captain' : 'Make captain'}</span>
                </button>
                {selZone !== 'pitch' && (
                  <button type="button" className="tf-btn tf-btn-sm" onClick={() => (moveTo(sel.player_id, 'pitch'), setSelected(null))} disabled={full}>
                    <Check /> <span>Start</span>
                  </button>
                )}
                {selZone !== 'bench' && (
                  <button type="button" className="tf-btn tf-btn-sm" onClick={() => (moveTo(sel.player_id, 'bench'), setSelected(null))}>
                    <Armchair /> <span>Bench</span>
                  </button>
                )}
                {selZone !== 'squad' && (
                  <button type="button" className="tf-btn tf-btn-sm tf-btn-quiet" onClick={() => (moveTo(sel.player_id, 'squad'), setSelected(null))}>
                    <LogOut /> <span>Out</span>
                  </button>
                )}
                <button type="button" className="tf-btn tf-btn-sm tf-btn-quiet !px-2" onClick={() => setSelected(null)} aria-label="Done">
                  <X />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        {!readOnly && (
          <div className="lue-savebar" data-dirty={dirty ? '' : undefined}>
            <div className="lue-status" aria-live="polite" data-testid="lineup-status">
              {saving ? (
                <>
                  <Loader2 className="animate-spin" /> Saving…
                </>
              ) : dirty ? (
                <>
                  <i className="lue-dot" /> Unsaved changes
                </>
              ) : saved ? (
                <>
                  <Check /> {justSaved ? 'Saved' : 'All changes saved'}
                </>
              ) : (
                <span className="text-muted">Not set yet</span>
              )}
            </div>
            {dirty && saved && (
              <button type="button" className="tf-btn tf-btn-sm tf-btn-quiet" onClick={discard} disabled={saving}>
                <RotateCcw /> <span className="max-sm:hidden">Discard</span>
              </button>
            )}
            <button type="button" className="tf-btn tf-btn-primary lue-save" onClick={save} disabled={!dirty || saving} data-testid="lineup-save">
              {saving ? <Loader2 className="animate-spin" /> : <Check />} Save lineup
            </button>
          </div>
        )}
      </div>

      {drag &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="lu-root lue-ghost-layer" style={{ ...teamPaint(teamColor), '--tok': `${tok}px` } as React.CSSProperties} aria-hidden>
            <motion.div className="lue-ghost" style={{ left: drag.x, top: drag.y }} initial={{ scale: 0.85 }} animate={{ scale: drag.over ? 1.12 : 0.95 }} transition={{ duration: 0.12 }}>
              <PlayerFace player={byId.get(drag.id)} captain={lineup.captain_player_id === drag.id} />
              <span className="lu-name">{shortName(byId.get(drag.id))}</span>
            </motion.div>
          </div>,
          document.body,
        )}
    </div>
  );
};

export default LineupEditor;
