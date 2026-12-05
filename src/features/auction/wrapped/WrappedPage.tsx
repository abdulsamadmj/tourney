/**
 * `/t/:slug/wrapped`: the Auction Wrapped story of a tournament (public like the big screen).
 *
 * A story viewer: progress bars, tap left / right (or arrow keys) to move, press and hold to
 * pause (Space toggles), about 5 s per slide. Each slide is the theme's skin (useWrappedSkin) in
 * a 1080x1920 box scaled to fit the screen, on black. "Save image" exports the current slide as a
 * 1080x1920 PNG (export.ts; phones get the share sheet so it goes straight to Instagram), "Save
 * video" as a story video (video/: MP4 H.264/AAC, the entrance animation, a slow push-in and the
 * slide's music), the "Save all" menu every slide as images or videos, "Copy link" the page URL,
 * "All stats" jumps to the stat sheet (the last slide, also opened directly with
 * `?slide=summary`; any slide kind works).
 *
 * Theme: always the tournament's theme chosen by its admins (stored server side), for every viewer,
 * signed in or not, on screen and in the PNG export. Only the tournament's admins may preview
 * another theme with `?theme=<id>` (or the shared skin with `?skin=shared`); for anyone else both
 * are ignored (resolveWrappedThemeId, useBlockThemePreview).
 *
 * Music (music/): the theme's built-in Web Audio loop or the admin's uploaded track
 * (extra_settings.wrapped), started by the first tap ("Tap to start"), mute remembered per viewer.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronUp, Download, Film, History, Images, LayoutGrid, Link2, Loader2, Pause, Play, Settings2, Share2, Volume2, VolumeX, X } from 'lucide-react';
import { useTournament } from '@/features/tournament/TournamentContext';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import { useBlockThemePreview, useTheme } from '@/theme/ThemeProvider';
import { canPickTournamentTheme } from '@/theme/resolveTheme';
import { wrappedSettingsOf, type WrappedMusic } from '@/lib/tournament/wrappedSettings';
import { useWrappedMusic } from './music/useWrappedMusic';
import { STORY_H, STORY_W, WRAPPED_SLIDES, type WrappedSlideKind, type WrappedStats } from './contract';
import { exportName, hasStory, slidesFor, videoName } from './slides';
import { useWrappedSkin } from './useWrappedSkin';
import { sharedWrappedSkin } from './SharedSkin';
import { canShareFiles, prefersShareSheet, shareOrDownload, slideToPng } from './export';
import { WrappedFrameClockContext, type WrappedFrameClock } from './frameClock';
import { slideMs } from './video/schedule';
import { unlockAudioContext, videoExportAvailable } from './video/support';
import type { FrameHost, SlideVideo } from './video';
import './wrapped.css';

const HOLD_MS = 220;
const BAR_H = 64;

type Load = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; stats: WrappedStats };

function useStats(tournamentId: string): Load {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  useEffect(() => {
    let alive = true;
    setLoad({ kind: 'loading' });
    dataService
      .getWrapped(tournamentId)
      .then(stats => alive && setLoad({ kind: 'ready', stats }))
      .catch(e => alive && setLoad({ kind: 'error', message: e instanceof Error ? e.message : String(e) }));
    return () => {
      alive = false;
    };
  }, [tournamentId]);
  return load;
}

/** Largest scale at which the 1080x1920 story fits the viewport minus the toolbar. */
function useFitScale(): number {
  const calc = () => {
    if (typeof window === 'undefined') return 0.3;
    const w = window.innerWidth;
    const h = window.innerHeight - BAR_H;
    return Math.max(0.05, Math.min(w / STORY_W, h / STORY_H));
  };
  const [scale, setScale] = useState(calc);
  useEffect(() => {
    const on = () => setScale(calc());
    window.addEventListener('resize', on);
    window.visualViewport?.addEventListener('resize', on);
    return () => {
      window.removeEventListener('resize', on);
      window.visualViewport?.removeEventListener('resize', on);
    };
  }, []);
  return scale;
}

export const WrappedPage: React.FC = () => {
  const { tournament, path, settings, isManager, viewer } = useTournament();
  // Non-admins always get the stored theme: a `?theme=` in a shared link is ignored for them
  // (the same rule as resolveWrappedThemeId).
  useBlockThemePreview(!canPickTournamentTheme(viewer.role));
  const load = useStats(tournament.id);
  const music = wrappedSettingsOf(settings).music;
  const shareUrl = typeof window !== 'undefined' ? `${window.location.origin}${path('/wrapped')}` : path('/wrapped');

  useEffect(() => {
    const prev = document.title;
    document.title = `Auction Wrapped · ${tournament.name}`;
    const html = document.documentElement;
    const prevOverflow = html.style.overflow;
    html.style.overflow = 'hidden';
    return () => {
      document.title = prev;
      html.style.overflow = prevOverflow;
    };
  }, [tournament.name]);

  if (load.kind === 'loading') {
    return (
      <div className="wr-page wr-page-msg" aria-busy="true">
        <Loader2 className="animate-spin" size={32} aria-label="Loading" />
      </div>
    );
  }
  if (load.kind === 'error') {
    return (
      <div className="wr-page wr-page-msg">
        <p>Could not load Auction Wrapped.</p>
        <p className="wr-page-small">{load.message}</p>
        <Link to={path('/')} className="wr-page-link">
          Back to {tournament.name}
        </Link>
      </div>
    );
  }
  if (!hasStory(load.stats)) {
    return (
      <div className="wr-page wr-page-msg">
        <p className="wr-page-big">No Wrapped yet</p>
        <p className="wr-page-small">The story appears once the auction has made its first sale.</p>
        <Link to={path('/')} className="wr-page-link">
          Back to {tournament.name}
        </Link>
      </div>
    );
  }
  return (
    <StoryViewer
      stats={load.stats}
      shareUrl={shareUrl}
      homePath={path('/')}
      replayPath={path('/replay')}
      music={music}
      settingsPath={isManager ? path('/admin/settings') : null}
      allowSkinPreview={isManager}
    />
  );
};

/** `?slide=<kind>` of the page URL, when it is a slide kind. */
function slideFromUrl(): WrappedSlideKind | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('slide');
  return raw && (WRAPPED_SLIDES as readonly string[]).includes(raw) ? (raw as WrappedSlideKind) : null;
}

/** The story viewer itself (also mounted by the dev preview with `?viewer=1`, on the sample stats). */
export const StoryViewer: React.FC<{
  stats: WrappedStats;
  shareUrl: string;
  homePath: string;
  /** The auction replay page (offered at the end of a finished auction's story). */
  replayPath: string;
  music: WrappedMusic;
  /** Admins: link to the Wrapped settings (music). */
  settingsPath: string | null;
  allowSkinPreview: boolean;
}> = ({ stats, shareUrl, homePath, replayPath, music: musicSetting, settingsPath, allowSkinPreview }) => {
  const themed = useWrappedSkin();
  const { themeId } = useTheme();
  // `?skin=shared` (admins) shows the shared skin in the tournament's theme (to compare with the theme's own)
  const { Slide } =
    allowSkinPreview && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('skin') === 'shared' ? sharedWrappedSkin : themed;
  const toast = useToast();
  const slides = useMemo(() => slidesFor(stats), [stats]);
  const count = slides.length;
  const scale = useFitScale();
  const [linked] = useState(slideFromUrl);

  const [index, setIndex] = useState(() => Math.max(0, linked ? slides.indexOf(linked) : 0));
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  const [busy, setBusy] = useState<null | 'one' | 'all' | 'video' | 'videos'>(null);
  const [menu, setMenu] = useState(false);
  const [videoProgress, setVideoProgress] = useState<{ p: number; at: number; of: number } | null>(null);
  const videoAbort = useRef<AbortController | null>(null);
  const [videoOk] = useState(videoExportAvailable);
  const [copied, setCopied] = useState(false);
  const [readyShare, setReadyShare] = useState<File[] | null>(null);
  const [hidden, setHidden] = useState(typeof document !== 'undefined' && document.hidden);
  const progressRef = useRef(0);
  const barRef = useRef<HTMLDivElement | null>(null);

  const kind = slides[index];
  const duration = slideMs(kind);
  const atEnd = index === count - 1;

  // Music: a "Tap to start" gate on a normal open (a direct ?slide= link opens straight away, the
  // sound button starts the music there). A viewer who muted it before skips the gate.
  const music = useWrappedMusic(musicSetting, themeId, !paused && !hidden);
  const [gate, setGate] = useState(() => music.enabled && !linked && !music.muted);
  const [run, setRun] = useState(0);
  const stopped = gate || paused || held || busy !== null || hidden || readyShare !== null || menu;
  const startStory = () => {
    setGate(false);
    music.start();
    progressRef.current = 0;
    setRun(r => r + 1); // replay the first slide's entrance
  };
  const lastIndex = useRef(index);
  useEffect(() => {
    if (lastIndex.current !== index) music.hit();
    lastIndex.current = index;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  const go = useCallback(
    (d: number) => {
      setIndex(i => {
        const n = Math.min(count - 1, Math.max(0, i + d));
        if (n !== i) progressRef.current = 0;
        else if (d < 0) progressRef.current = 0;
        return n;
      });
    },
    [count]
  );

  useEffect(() => {
    const on = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  // progress clock (rAF; written straight to the active bar to avoid a render per frame)
  useEffect(() => {
    progressRef.current = 0;
  }, [index]);
  useEffect(() => {
    if (stopped) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      progressRef.current = Math.min(1, progressRef.current + dt / duration);
      if (barRef.current) barRef.current.style.transform = `scaleX(${progressRef.current})`;
      if (progressRef.current >= 1) {
        if (!atEnd) go(1);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [stopped, duration, atEnd, go, index]);

  // keyboard
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (gate && (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowRight')) {
        e.preventDefault();
        startStory();
        return;
      }
      if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === ' ') {
        e.preventDefault();
        setPaused(p => !p);
      } else return;
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [go, gate]);

  // tap left/right, press-and-hold pauses
  const press = useRef<{ t: number; x: number; timer: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const timer = window.setTimeout(() => setHeld(true), HOLD_MS);
    press.current = { t: performance.now(), x: e.clientX, timer };
  };
  const endPress = (e: React.PointerEvent<HTMLDivElement>, cancel = false) => {
    const p = press.current;
    press.current = null;
    if (!p) return;
    window.clearTimeout(p.timer);
    const wasHold = performance.now() - p.t >= HOLD_MS;
    setHeld(false);
    if (cancel || wasHold) return;
    const rect = e.currentTarget.getBoundingClientRect();
    go(e.clientX - rect.left < rect.width * 0.3 ? -1 : 1);
  };

  // ---- export: render a copy offscreen at 1:1 (still for the PNG; animated, then still, for the
  // video's keyframes), then serialize it -----------------------------------------------------------
  const [frame, setFrame] = useState<{ kind: WrappedSlideKind; index: number; n: number; still: boolean; clock: number | null } | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const pending = useRef<(() => void) | null>(null);
  const cache = useRef(new Map<number, File>());
  const videoCache = useRef(new Map<number, { file: File; video: SlideVideo }>());
  const probe = useRef<WrappedFrameClock['probe']>({ used: false, until: 0 });
  useLayoutEffect(() => {
    if (frame && pending.current) {
      const done = pending.current;
      pending.current = null;
      requestAnimationFrame(() => done());
    }
  }, [frame]);

  const showFrame = useCallback(async (next: { kind: WrappedSlideKind; index: number; n: number; still: boolean; clock: number | null }): Promise<HTMLElement> => {
    await new Promise<void>(resolve => {
      pending.current = resolve;
      setFrame(next);
    });
    const node = hostRef.current?.firstElementChild as HTMLElement | null;
    if (!node) throw new Error('Slide not rendered');
    return node;
  }, []);

  const renderPng = useCallback(
    async (i: number): Promise<File> => {
      const hit = cache.current.get(i);
      if (hit) return hit;
      const node = await showFrame({ kind: slides[i], index: i, n: Math.random(), still: true, clock: null });
      const blob = await slideToPng(node);
      const file = new File([blob], exportName(stats, slides[i], i), { type: 'image/png' });
      cache.current.set(i, file);
      return file;
    },
    [slides, stats, showFrame]
  );

  const renderVideo = useCallback(
    async (i: number, signal: AbortSignal, onProgress: (p: number) => void, audioContext: AudioContext | null): Promise<{ file: File; video: SlideVideo }> => {
      const hit = videoCache.current.get(i);
      if (hit) return hit;
      const { makeSlideVideo, musicForClip, slideOffsetMs } = await import('./video');
      const n = Math.random();
      probe.current = { used: false, until: 0 };
      const host: FrameHost = {
        render: mode => showFrame({ kind: slides[i], index: i, n: mode.still ? n + 1 : n, still: mode.still, clock: mode.clock }),
        probe: () => probe.current,
      };
      const video = await makeSlideVideo({
        host,
        kind: slides[i],
        music: musicForClip(musicSetting, themeId, slideOffsetMs(slides, i)),
        audioContext,
        signal,
        onProgress,
      });
      const file = new File([video.blob], videoName(stats, slides[i], i, video.container), { type: video.blob.type || `video/${video.container}` });
      const out = { file, video };
      videoCache.current.set(i, out);
      if (import.meta.env.DEV) (window as unknown as { __wrappedVideoLast?: unknown }).__wrappedVideoLast = { ...video, blob: undefined, name: file.name };
      return out;
    },
    [slides, stats, showFrame, musicSetting, themeId]
  );

  const deliver = async (files: File[]) => {
    const outcome = await shareOrDownload(files, {
      title: `${stats.tournament.name} · Auction Wrapped`,
      preferShare: prefersShareSheet(),
    });
    const videos = files.filter(f => f.type.startsWith('video/')).length;
    if (outcome === 'needs-tap') setReadyShare(files);
    else if (outcome === 'downloaded') {
      if (videos) toast.success(videos > 1 ? `${videos} videos saved` : 'Video saved', '1080 × 1920, ready for your story');
      else toast.success(files.length > 1 ? `${files.length} images saved` : 'Image saved', '1080 × 1920, ready for your story');
    }
  };

  const saveOne = async () => {
    if (busy) return;
    setBusy('one');
    try {
      await deliver([await renderPng(index)]);
    } catch (e) {
      toast.error('Could not save the image', e instanceof Error ? e.message : String(e));
    } finally {
      setFrame(null);
      setBusy(null);
    }
  };

  const saveAll = async () => {
    setMenu(false);
    if (busy) return;
    setBusy('all');
    try {
      const files: File[] = [];
      for (let i = 0; i < count; i++) files.push(await renderPng(i));
      await deliver(files);
    } catch (e) {
      toast.error('Could not save the images', e instanceof Error ? e.message : String(e));
    } finally {
      setFrame(null);
      setBusy(null);
    }
  };

  /** Videos of slides `which` (one, or every slide), with progress and cancel. */
  const saveVideos = async (which: number[]) => {
    setMenu(false);
    if (busy) return;
    // inside the tap: an AudioContext iOS lets play (the real-time fallback records the music through it)
    const audioContext = musicSetting !== 'off' ? unlockAudioContext() : null;
    const ctrl = new AbortController();
    videoAbort.current = ctrl;
    setBusy(which.length > 1 ? 'videos' : 'video');
    setVideoProgress({ p: 0, at: 1, of: which.length });
    try {
      const made: { file: File; video: SlideVideo }[] = [];
      for (let j = 0; j < which.length; j++) {
        setVideoProgress({ p: 0, at: j + 1, of: which.length });
        // a re-render per encoded frame would slow the export down: at most ~8 updates a second
        let last = 0;
        const onProgress = (p: number) => {
          const now = performance.now();
          if (p < 1 && now - last < 120) return;
          last = now;
          setVideoProgress({ p, at: j + 1, of: which.length });
        };
        made.push(await renderVideo(which[j], ctrl.signal, onProgress, audioContext));
      }
      setVideoProgress(null);
      if (made.some(m => m.video.container === 'webm')) {
        toast.info('Saved as WebM', 'This browser cannot make MP4 videos, and Instagram may not take WebM. For story-ready MP4, use Chrome or Safari.');
      } else if (made.some(m => m.video.audio === null && musicSetting !== 'off')) {
        toast.info('Saved without sound', 'This browser cannot encode audio for the video.');
      }
      await deliver(made.map(m => m.file));
    } catch (e) {
      if ((e as { name?: string })?.name !== 'AbortError') {
        toast.error(which.length > 1 ? 'Could not save the videos' : 'Could not save the video', e instanceof Error ? e.message : String(e));
      }
    } finally {
      void audioContext?.close().catch(() => undefined);
      videoAbort.current = null;
      setVideoProgress(null);
      setFrame(null);
      setBusy(null);
    }
  };

  const shareReady = async () => {
    const files = readyShare;
    setReadyShare(null);
    if (!files) return;
    const outcome = await shareOrDownload(files, { title: `${stats.tournament.name} · Auction Wrapped`, preferShare: true });
    if (outcome === 'downloaded') toast.success(files.some(f => f.type.startsWith('video/')) ? 'Video saved' : 'Image saved');
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = shareUrl;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const touch = prefersShareSheet();
  const shareLabel = touch && canShareFiles([new File([''], 'x.png', { type: 'image/png' })]) ? 'Share' : 'Save image';
  const shareVideo = touch && canShareFiles([new File([''], 'x.mp4', { type: 'video/mp4' })]);
  const videoPct = videoProgress ? Math.round(videoProgress.p * 100) : 0;
  const boxW = Math.round(STORY_W * scale);
  const boxH = Math.round(STORY_H * scale);

  return (
    <div className="wr-page" data-wrapped-viewer="">
      <div className="wr-stage" style={{ height: `calc(100dvh - ${BAR_H}px)` }}>
        <div className="wr-story" style={{ width: boxW, height: boxH }}>
          <div className="wr-story-inner" style={{ transform: `scale(${scale})` }}>
            <Slide key={`${kind}-${index}-${run}`} kind={kind} stats={stats} index={index} count={count} still={false} shareUrl={shareUrl} />
          </div>

          <div className="wr-progress" aria-hidden>
            {slides.map((k, i) => (
              <div key={k} className="wr-progress-track">
                <div
                  ref={i === index ? barRef : undefined}
                  className="wr-progress-fill"
                  style={{ transform: `scaleX(${i < index ? 1 : i === index ? progressRef.current : 0})` }}
                />
              </div>
            ))}
          </div>
          <div className="wr-topbar">
            {stats.finished === false && <span className="wr-live">Live · so far</span>}
            {music.enabled && !gate && (
              <button
                type="button"
                className="wr-icon"
                onClick={music.toggleMute}
                aria-label={!music.started || music.muted ? 'Sound on' : 'Mute'}
                aria-pressed={music.started && !music.muted}
                data-action="sound"
              >
                {!music.started || music.muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
              </button>
            )}
            {settingsPath && (
              <Link to={settingsPath} className="wr-icon" aria-label="Wrapped settings" title="Wrapped settings (admins)">
                <Settings2 size={18} />
              </Link>
            )}
            <button type="button" className="wr-icon" onClick={() => setPaused(p => !p)} aria-label={paused ? 'Play' : 'Pause'}>
              {paused ? <Play size={18} /> : <Pause size={18} />}
            </button>
            <Link to={homePath} className="wr-icon" aria-label="Close">
              <X size={20} />
            </Link>
          </div>

          <div
            className="wr-tap"
            onPointerDown={onPointerDown}
            onPointerUp={e => endPress(e)}
            onPointerCancel={e => endPress(e, true)}
            onPointerLeave={e => press.current && endPress(e, true)}
            onContextMenu={e => e.preventDefault()}
            role="presentation"
          />
          <span className="sr-only" aria-live="polite">
            Slide {index + 1} of {count}
          </span>
          {gate && (
            <button type="button" className="wr-gate" onClick={startStory} data-action="tap-to-start" autoFocus>
              <span className="wr-gate-disc">
                <Volume2 size={34} />
              </span>
              <span className="wr-gate-title">Tap to start</span>
              <span className="wr-gate-sub">with sound</span>
            </button>
          )}
        </div>
      </div>

      <div className="wr-bar" style={{ height: BAR_H }}>
        <button type="button" className="wr-btn wr-btn-primary" onClick={saveOne} disabled={busy !== null} data-action="save-one">
          {busy === 'one' ? <Loader2 size={18} className="animate-spin" /> : touch ? <Share2 size={18} /> : <Download size={18} />}
          <span>{shareLabel}</span>
        </button>
        {videoOk && (
          <button
            type="button"
            className="wr-btn"
            onClick={() => saveVideos([index])}
            disabled={busy !== null}
            data-action="save-video"
            aria-label={shareVideo ? 'Share video' : 'Save video'}
          >
            {busy === 'video' ? <Loader2 size={18} className="animate-spin" /> : <Film size={18} />}
            <span className="wr-lab-long">{shareVideo ? 'Share video' : 'Save video'}</span>
            <span className="wr-lab-short">Video</span>
          </button>
        )}
        <div className="wr-menu-wrap">
          <button
            type="button"
            className="wr-btn wr-btn-compact"
            onClick={() => setMenu(m => !m)}
            aria-label="Save all"
            disabled={busy !== null}
            aria-haspopup="menu"
            aria-expanded={menu}
            data-action="save-all-menu"
          >
            {busy === 'all' || busy === 'videos' ? <Loader2 size={18} className="animate-spin" /> : <Images size={18} />}
            <span>Save all</span>
            <ChevronUp size={16} className="wr-menu-caret" data-open={menu ? '' : undefined} aria-hidden />
          </button>
          {menu && (
            <>
              <div className="wr-menu-scrim" onClick={() => setMenu(false)} aria-hidden />
              <div className="wr-menu" role="menu" aria-label="Save all">
                <button type="button" role="menuitem" className="wr-menu-item" onClick={saveAll} data-action="save-all">
                  <Images size={18} />
                  <span>All images</span>
                  <span className="wr-menu-hint">PNG</span>
                </button>
                {videoOk ? (
                  <button type="button" role="menuitem" className="wr-menu-item" onClick={() => saveVideos(slides.map((_, i) => i))} data-action="save-all-videos">
                    <Film size={18} />
                    <span>All videos</span>
                    <span className="wr-menu-hint">MP4</span>
                  </button>
                ) : (
                  <p className="wr-menu-note" data-video-unsupported="">
                    Videos need a newer browser (Chrome, or Safari on iOS 16.4+).
                  </p>
                )}
              </div>
            </>
          )}
        </div>
        {slides.includes('summary') && kind !== 'summary' && (
          <button type="button" className="wr-btn wr-btn-compact" onClick={() => go(count - 1 - index)} data-action="all-stats" aria-label="All stats">
            <LayoutGrid size={18} />
            <span>All stats</span>
          </button>
        )}
        <button type="button" className="wr-btn wr-btn-compact" onClick={copyLink} data-action="copy-link" aria-label={copied ? 'Copied' : 'Copy link'}>
          {copied ? <Check size={18} /> : <Link2 size={18} />}
          <span>{copied ? 'Copied' : 'Copy link'}</span>
        </button>
        {/* The end of the story (outro and the stat sheet): the whole auction, played back */}
        {stats.finished && (kind === 'outro' || kind === 'summary' || index === count - 1) && (
          <Link to={replayPath} className="wr-btn wr-btn-compact" data-action="replay" aria-label="Replay">
            <History size={18} />
            <span>Replay</span>
          </Link>
        )}
      </div>

      {videoProgress && (
        <div className="wr-ready wr-making" role="status" aria-live="polite" data-video-progress={videoPct}>
          <div className="wr-making-text">
            <p>{videoProgress.of > 1 ? `Making video ${videoProgress.at} of ${videoProgress.of}` : 'Making video'}</p>
            <div className="wr-making-bar" aria-hidden>
              <div style={{ transform: `scaleX(${videoProgress.p})` }} />
            </div>
          </div>
          <span className="wr-making-pct">{videoPct}%</span>
          <button type="button" className="wr-btn" onClick={() => videoAbort.current?.abort()} data-action="cancel-video">
            Cancel
          </button>
        </div>
      )}

      {readyShare && (
        <div className="wr-ready" role="dialog" aria-label="Share">
          <p>
            {(() => {
              const v = readyShare.filter(f => f.type.startsWith('video/')).length;
              const noun = v ? 'video' : 'image';
              return readyShare.length > 1 ? `${readyShare.length} ${noun}s ready` : `${noun[0].toUpperCase()}${noun.slice(1)} ready`;
            })()}
          </p>
          <button type="button" className="wr-btn wr-btn-primary" onClick={shareReady}>
            <Share2 size={18} />
            <span>Tap to share</span>
          </button>
          <button type="button" className="wr-btn" onClick={() => setReadyShare(null)}>
            Cancel
          </button>
        </div>
      )}

      {/* offscreen 1:1 copy for the PNG and video export (the frame clock: video/capture.ts) */}
      <div ref={hostRef} className="wr-export-host" aria-hidden>
        {frame && (
          <WrappedFrameClockContext.Provider value={{ t: frame.clock, probe: probe.current }}>
            <Slide key={frame.n} kind={frame.kind} stats={stats} index={frame.index} count={count} still={frame.still} shareUrl={shareUrl} />
          </WrappedFrameClockContext.Provider>
        )}
      </div>
    </div>
  );
};

export default WrappedPage;
