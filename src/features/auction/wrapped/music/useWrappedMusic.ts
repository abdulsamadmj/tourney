/**
 * Music for the Wrapped viewer. Browsers only start audio from a user gesture, so nothing loads
 * or plays until `start()` is called from a tap ("Tap to start" or the sound button); the player
 * module (player.ts, Web Audio) is imported then, lazily. The mute choice is remembered per
 * viewer (localStorage). Music fades out while the story is paused or the tab is hidden, and
 * loops until the viewer leaves. The PNG export never touches it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { WrappedMusic } from '@/lib/tournament/wrappedSettings';
import type { MusicController } from './player';
import { trackSrc } from './api';

export const WRAPPED_MUTED_KEY = 'tourney:wrapped:muted';

function readMuted(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(WRAPPED_MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

export interface WrappedMusicState {
  /** There is music to play ('off' in the settings: false, and no sound UI). */
  enabled: boolean;
  /** start() has run (a gesture happened). */
  started: boolean;
  muted: boolean;
  /** Call from a tap: loads the player and starts (unmuting when `unmute`). */
  start: (unmute?: boolean) => void;
  toggleMute: () => void;
  /** Accent for a slide change. */
  hit: () => void;
}

type PlayerModule = typeof import('./player');

export function useWrappedMusic(music: WrappedMusic, themeId: string, running: boolean): WrappedMusicState {
  const enabled = music !== 'off';
  const [started, setStarted] = useState(false);
  const [muted, setMuted] = useState(readMuted);
  const mod = useRef<PlayerModule | null>(null);
  const ctrl = useRef<{ source: string; c: MusicController } | null>(null);
  const [ready, setReady] = useState(0);
  const source = typeof music === 'object' ? `track:${music.url}` : `builtin:${themeId}`;
  const live = useRef({ running, muted });
  live.current = { running, muted };

  // Fetch the player module ahead (small), so the first tap can start audio synchronously: iOS
  // only unlocks audio created and started inside the gesture itself.
  useEffect(() => {
    if (!enabled || mod.current) return;
    let alive = true;
    void import('./player').then(m => {
      if (alive) mod.current = m;
    });
    return () => {
      alive = false;
    };
  }, [enabled]);

  const build = useCallback((): boolean => {
    const m = mod.current;
    if (!m) return false;
    if (ctrl.current?.source === source) return true;
    ctrl.current?.c.dispose();
    const c = typeof music === 'object' ? m.createTrackMusic(trackSrc(music.url)) : m.createBuiltinMusic(themeId);
    ctrl.current = c ? { source, c } : null;
    setReady(n => n + 1);
    return !!c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  const start = useCallback(
    (unmute = false) => {
      if (!enabled) return;
      const isMuted = unmute ? false : live.current.muted;
      if (unmute) {
        setMuted(false);
        try {
          localStorage.setItem(WRAPPED_MUTED_KEY, '0');
        } catch {
          // private mode: not remembered
        }
      }
      setStarted(true);
      // inside the gesture: create and start now
      if (build()) ctrl.current?.c.setActive(!isMuted);
    },
    [enabled, build],
  );

  // After the first tap: a source change (another theme, a new track) or a late module load.
  useEffect(() => {
    if (!started || !enabled) return;
    if (build()) return;
    let alive = true;
    void import('./player').then(m => {
      mod.current = m;
      if (alive) build();
    });
    return () => {
      alive = false;
    };
  }, [started, enabled, build]);

  useEffect(
    () => () => {
      ctrl.current?.c.dispose();
      ctrl.current = null;
    },
    [],
  );

  // Fade in / out with the story.
  useEffect(() => {
    ctrl.current?.c.setActive(enabled && started && running && !muted);
  }, [enabled, started, running, muted, ready]);

  const toggleMute = useCallback(() => {
    if (!started) {
      start(true);
      return;
    }
    const next = !live.current.muted;
    try {
      localStorage.setItem(WRAPPED_MUTED_KEY, next ? '1' : '0');
    } catch {
      // not remembered
    }
    setMuted(next);
    // inside the gesture, so a context created earlier can resume on iOS
    ctrl.current?.c.setActive(!next && live.current.running);
  }, [started, start]);

  const hit = useCallback(() => {
    if (started && !live.current.muted) ctrl.current?.c.hit();
  }, [started]);

  return { enabled, started, muted, start, toggleMute, hit };
}
