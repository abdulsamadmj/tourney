import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { OverlayProps, SoldEvent } from '../types';
import { walletLeft } from '../../live';
import { stopAllScheduled } from '@/lib/sfx';
import { startOf, useHammerBus } from './bus';
import { T, ease, sample } from './choreo';
import { Gavel2D } from './Gavel2D';
import { Crest, fillOf, fmt, frozenFor, inkOn, nameScale, posShort, splitName, useDoneAfter } from './shared';
import { stageNow } from '../../live/stageClock';

/** Milliseconds since the sale, every frame until `end` (frozen by `?hmt=`). */
function useSaleClock(ev: SoldEvent, end: number): number {
  const frozen = frozenFor(ev.id);
  const [t, setT] = useState(() => frozen ?? stageNow() - startOf(ev));
  useEffect(() => {
    if (frozen != null) return;
    const t0 = startOf(ev);
    let raf = 0;
    const step = () => {
      const x = stageNow() - t0;
      setT(x);
      if (x < end) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [ev, end, frozen]);
  return t;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** Crest aspect (viewBox 106 x 126). */
const CREST_AR = 106 / 126;
/** Second-impact screen shake (px), decaying, x / y out of phase. */
const SHAKE = [14, -10, 7, -4, 2, 0];

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * SOLD (5600ms, skippable).
 * 0-700: the gavel winds up and smashes the block (Stage scene / 2D gavel; flash, shake, dust).
 * 880-1030: a very big club crest SMASHES onto the screen (huge → settled, hard landing,
 * shake, dust burst, its own sound) under a brass `SOLD TO` bar, team name below.
 * 2300-2750: the crest flies left into the sold page; the team slab wipes in behind it.
 * 2900: price plaque lands (static from here, 2.2s); 5100: out; 5600: done.
 * Hold frame: photo + name, crest + team, price, purse left.
 */
export const HammerSoldCeremony: React.FC<OverlayProps<SoldEvent>> = ({ event, live, onDone, reducedMotion: reduced, compact }) => {
  const bus = useHammerBus();
  useDoneAfter(event, T.soldDone, onDone, true);
  const t = useSaleClock(event, T.soldDone);
  const team = event.team ? live.teamsById[event.team.id] ?? event.team : null;
  const fill = fillOf(team);
  const ink = inkOn(fill);
  const left = team ? walletLeft(team) : null;
  const { first, last } = splitName(event.player.full_name);
  const cue = useMemo(() => ({ id: event.id, kind: 'sold' as const, t0: startOf(event), frozen: frozenFor(event.id) }), [event]);

  // Skipped mid-ceremony: silence the cues still scheduled (cheer, fanfare, plaque knock).
  // Guarded against StrictMode's mount / unmount / mount in dev.
  useEffect(() => {
    const mountedAt = stageNow();
    return () => {
      const elapsed = stageNow() - startOf(event);
      if (stageNow() - mountedAt > 150 && elapsed < T.soldDone - 200) stopAllScheduled(0.12);
    };
  }, [event]);

  /* ---------------- timeline ---------------- */
  const r = reduced;
  const out = 1 - clamp01((t - T.soldOut) / 250);
  const flash = r ? 0 : t >= T.soldImpact ? 0.5 * clamp01(1 - (t - T.soldImpact) / 220) : 0;
  const crestPhase = !r && t >= T.crestIn && t < T.crestMoveEnd;
  const smashK = ease.in(clamp01((t - T.crestIn) / (T.crestHit - T.crestIn)));
  const smashScale = 3.4 - 2.4 * smashK;
  const crestOpacity = clamp01((t - T.crestIn) / 60);
  const moveK = ease.inOut(clamp01((t - T.crestMove) / (T.crestMoveEnd - T.crestMove)));
  const hitT = t - T.crestHit;
  const shakeF = Math.floor(hitT / 16.7);
  const shake = !r && hitT >= 0 && shakeF < SHAKE.length ? [SHAKE[shakeF], -(SHAKE[shakeF + 1] ?? 0)] : [0, 0];
  const scrim = r ? 0 : clamp01((t - T.crestIn) / 100) * (1 - clamp01((t - T.crestMove) / 300));
  const soldToK = r ? 0 : clamp01(hitT / 120) * (1 - clamp01((t - T.crestMove) / 150));
  const dustT = hitT / 1000;
  const pageK = r ? clamp01(t / 150) : clamp01((t - T.crestMove) / 250);
  const stampOn = r ? clamp01(t / 150) : t >= T.soldStamp ? 1 : 0;
  const stampScale = r ? 1 : sample([[T.soldStamp, 1.35], [T.soldStamp + 120, 1, ease.out]], t);
  const slabK = r ? clamp01(t / 150) : ease.snap(clamp01((t - T.soldSlab) / 260));
  const plaqueOn = r ? clamp01(t / 150) : t >= T.soldPlaque ? clamp01((t - T.soldPlaque) / 60) : 0;
  const plaqueY = r ? 0 : sample([[T.soldPlaque, -40], [T.soldPlaque + 140, 0, ease.in]], t);
  const nameOn = r ? clamp01(t / 150) : clamp01((t - T.soldPlaque) / 200);
  const targetOn = r || t >= T.crestMoveEnd;

  /* ---------------- geometry: where the flying crest lands ---------------- */
  const rootRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<SVGSVGElement>(null);
  const [geo, setGeo] = useState<{ root: Box; target: Box } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const root = rootRef.current?.getBoundingClientRect();
      const tg = targetRef.current?.getBoundingClientRect();
      if (!root || !tg) return;
      setGeo({ root: { x: root.left, y: root.top, w: root.width, h: root.height }, target: { x: tg.left - root.left, y: tg.top - root.top, w: tg.width, h: tg.height } });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [bus.layout, compact]);

  let crestLayer: React.ReactNode = null;
  if (geo && crestPhase) {
    const { root, target } = geo;
    const bigH = Math.min(root.h * (compact ? 0.42 : 0.46), (root.w * 0.62) / CREST_AR);
    const bigW = bigH * CREST_AR;
    const cx = root.w / 2;
    const cy = root.h * 0.5;
    const sBig = bigH / target.h;
    const tcx = target.x + target.w / 2;
    const tcy = target.y + target.h / 2;
    const s = (sBig * smashScale) * (1 - moveK) + 1 * moveK;
    const dx = (cx - tcx) * (1 - moveK);
    const dy = (cy - tcy) * (1 - moveK);
    const barW = Math.max(bigW * 1.15, Math.min(root.w * 0.6, 520));
    const specks = Array.from({ length: 18 }, (_, i) => {
      const a = (i / 18) * Math.PI * 2 + (i % 3) * 0.21;
      const v = 0.55 + ((i * 37) % 11) / 22;
      const d = bigH * (0.42 + v * 0.9 * (1 - Math.exp(-4 * dustT)));
      const fall = 0.35 * bigH * dustT * dustT;
      const life = clamp01(1 - dustT / (0.5 + v * 0.3));
      return { x: cx + Math.cos(a) * d * 1.1, y: cy + Math.sin(a) * d * 0.9 + fall, o: hitT >= 0 ? life * 0.8 : 0, s: 4 + ((i * 13) % 5) };
    });
    const ringK = clamp01(hitT / 380);
    crestLayer = (
      <>
        <div className="hm-ov-scrim" style={{ opacity: scrim * 0.86 }} />
        {hitT >= 0 && ringK < 1 && (
          <div
            className="hm-crest-ring"
            style={{ left: cx - bigH * 0.62, top: cy - bigH * 0.62, width: bigH * 1.24, height: bigH * 1.24, opacity: 0.55 * (1 - ringK), transform: `scale(${0.85 + 0.9 * ease.out(ringK)})` }}
          />
        )}
        {specks.map((p, i) =>
          p.o > 0.01 ? <span key={i} className="hm-speck" style={{ left: p.x, top: p.y, width: p.s, height: p.s, opacity: p.o }} /> : null
        )}
        <div
          className="hm-soldto"
          style={{
            left: cx - barW / 2,
            width: barW,
            top: cy - bigH / 2 - Math.max(30, root.h * 0.06) * 1.3 - root.h * 0.025,
            fontSize: Math.max(18, root.h * 0.06),
            opacity: soldToK,
            clipPath: `inset(0 ${(1 - clamp01(hitT / 120)) * 50}% 0 ${(1 - clamp01(hitT / 120)) * 50}%)`,
          }}
        >
          Sold to
        </div>
        <div className="hm-soldto-team" style={{ left: 0, right: 0, top: cy + bigH / 2 + root.h * 0.025, fontSize: Math.max(20, Math.min(root.h * 0.08, (root.w * 0.9) / Math.max(6, (team?.name.length ?? 6) * 0.5))), opacity: soldToK }}>
          {team?.name ?? ''}
        </div>
        <Crest
          team={team}
          keyline
          className="hm-fly-crest"
          style={{
            left: target.x,
            top: target.y,
            width: target.w,
            height: target.h,
            opacity: crestOpacity,
            transform: `translate(${dx}px, ${dy}px) scale(${s})`,
          }}
        />
      </>
    );
  }

  const gavelFlash = <div className="hm-ov-flash" style={{ opacity: flash }} />;
  const shakeStyle: React.CSSProperties = shake[0] || shake[1] ? { transform: `translate(${shake[0]}px, ${shake[1]}px)` } : {};

  const priceBlock = (
    <div className="hm-sold-plaque-in" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
      <div className="hm-plaque">
        <span className="hm-value-box">
          <span className="hm-value hm-num">{fmt(event.price)}</span>
        </span>
        <span className="hm-unit">TKN</span>
      </div>
      {left != null && (
        <div className="hm-sold-left hm-num">
          <span>Left</span>
          {fmt(left)}
        </div>
      )}
    </div>
  );

  /* ---------------- compact (consoles): 2D gavel strike, then the crest smash ---------------- */
  if (compact) {
    return (
      <div className="hm-ov" ref={rootRef} style={{ opacity: out }}>
        <div style={{ position: 'absolute', inset: 0, ...shakeStyle }}>
          <div className="hm-cmp-sold">
            {t < T.crestIn || r ? <Gavel2D cue={cue} reduced={r} style={{ width: 120, opacity: r ? 0 : 1, position: r ? 'absolute' : undefined }} /> : null}
            <div className="hm-sold-word" style={{ opacity: stampOn, transform: `scale(${stampScale})`, transformOrigin: '50% 50%' }}>
              Sold
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, opacity: Math.max(pageK, r ? 1 : 0) }}>
              <Crest team={team} ref={targetRef} style={{ height: 44, visibility: targetOn ? 'visible' : 'hidden' }} keyline />
              <span className="hm-cmp-team">{team?.name ?? 'Sold'}</span>
            </div>
            <div style={{ opacity: plaqueOn, transform: `translateY(${plaqueY * 0.5}px)` }}>
              <span className="hm-cmp-amt hm-num">{fmt(event.price)} TKN</span>
            </div>
            <div className="hm-label" style={{ opacity: nameOn }}>
              {event.player.full_name}
            </div>
          </div>
          {crestLayer}
          {gavelFlash}
        </div>
      </div>
    );
  }

  /* ---------------- phone portrait / short: the stage's own gavel strikes first ---------------- */
  if (bus.layout !== 'desk') {
    const photo = event.player.photo_url;
    const short = bus.layout === 'short';
    const pageBg = r ? 1 : clamp01((t - T.crestMove) / 200);
    return (
      <div className="hm-ov" ref={rootRef} data-layout={bus.layout} style={{ opacity: out }}>
        <div style={{ position: 'absolute', inset: 0, ...shakeStyle }}>
          <div className={short ? 'hm-sold-s' : 'hm-sold-p'} style={{ background: `rgba(10,16,13,${pageBg})` }}>
            {short ? (
              <>
                <div className="hm-sold-p-photo" style={{ opacity: pageK }}>
                  {photo && <img src={photo} alt={event.player.full_name} />}
                  <div className="hm-p-hero-scrim" />
                  <div className="hm-p-name" style={{ opacity: nameOn }}>
                    {first && <div className="hm-first">{first}</div>}
                    <div className="hm-surname">{last}</div>
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2.4vh', minWidth: 0 }}>
                  <div className="hm-sold-word" style={{ opacity: stampOn, transform: `scale(${stampScale})` }}>
                    Sold
                  </div>
                  <div className="hm-sold-p-team" style={{ background: fill, color: ink, clipPath: `inset(0 ${(1 - slabK) * 100}% 0 0)` }}>
                    <Crest team={team} ref={targetRef} className="hm-sold-crest" style={{ height: '12vh', visibility: targetOn ? 'visible' : 'hidden' }} keyline />
                    <span className="hm-sold-team" style={{ fontSize: 'clamp(18px, 7vh, 40px)' }}>
                      {team?.name}
                    </span>
                  </div>
                  <div style={{ opacity: plaqueOn, transform: `translateY(${plaqueY}px)`, ['--hm-fs-bid' as string]: 'clamp(40px, 22vh, 120px)' } as React.CSSProperties}>
                    {priceBlock}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="hm-sold-word" style={{ opacity: stampOn, transform: `scale(${stampScale})` }}>
                  Sold
                </div>
                <div className="hm-sold-p-photo" style={{ opacity: pageK }}>
                  {photo && <img src={photo} alt={event.player.full_name} />}
                  <div className="hm-p-hero-scrim" />
                  <div className="hm-p-name" style={{ opacity: nameOn }}>
                    {first && (
                      <div className="hm-first" style={{ fontSize: 'clamp(12px, 2vh, 28px)' }}>
                        {first}
                      </div>
                    )}
                    <div className="hm-surname" style={{ fontSize: 'clamp(26px, 5.2vh, 70px)' }}>
                      {last}
                    </div>
                  </div>
                </div>
                <div className="hm-sold-p-team" style={{ background: fill, color: ink, clipPath: `inset(0 ${(1 - slabK) * 100}% 0 0)` }}>
                  <Crest team={team} ref={targetRef} className="hm-sold-crest" style={{ visibility: targetOn ? 'visible' : 'hidden' }} keyline />
                  <span className="hm-sold-team">{team?.name}</span>
                </div>
                <div style={{ opacity: plaqueOn, transform: `translateY(${plaqueY}px)`, ['--hm-fs-bid' as string]: 'clamp(56px, 15vh, 170px)', ['--hm-fs-unit' as string]: 'clamp(11px, 2vh, 24px)' } as React.CSSProperties}>
                  {priceBlock}
                </div>
              </>
            )}
          </div>
          {crestLayer}
          {gavelFlash}
        </div>
      </div>
    );
  }

  /* ---------------- desk: over the 3D (or 2D) rostrum ---------------- */
  const vh = window.innerHeight;
  const restCard = bus.card;
  const card = bus.scene === 'ready' && bus.revealCard ? bus.revealCard : restCard;
  const showDomPhoto = (bus.scene !== 'ready' || bus.photoFailed === event.player.id) && pageK > 0;
  // The name stays at its rest place through the strike, then sits under the card in the reveal,
  // always on the dark fascia under a scrim.
  const restLeft = restCard ? restCard.x : window.innerWidth * 0.72;
  const revealLeft = card ? card.x : restLeft;
  const revealTop = Math.max(card ? card.y + card.h + vh * 0.02 : 0, vh * 0.76);
  const restNameK = r ? 0 : 1 - clamp01((t - T.soldReveal) / 180);

  return (
    <div className="hm-ov" ref={rootRef} data-layout="desk" style={{ opacity: out }}>
      <div style={{ position: 'absolute', inset: 0, ...shakeStyle }}>
        {/* Page scrims: behind the left info column and the plaque only; the gavel and card stay clear. */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            opacity: pageK,
            background: 'linear-gradient(90deg, rgba(10,16,13,0.9) 0, rgba(10,16,13,0.6) 40%, transparent 56%), linear-gradient(180deg, rgba(10,16,13,0.75) 0, transparent 22%)',
          }}
        />
        {showDomPhoto && card && (
          <div className="hm-sold-photo" style={{ left: card.x, top: card.y, width: card.w, height: card.h, opacity: pageK }}>
            {event.player.photo_url && <img src={event.player.photo_url} alt={event.player.full_name} />}
          </div>
        )}
        <div className="hm-sold-word" style={{ opacity: stampOn, transform: `scale(${stampScale})` }}>
          Sold
        </div>
        <div className="hm-sold-slab" style={{ background: fill, color: ink, clipPath: `inset(0 ${(1 - slabK) * 100}% 0 0)` }}>
          <Crest team={team} ref={targetRef} className="hm-sold-crest" style={{ visibility: targetOn ? 'visible' : 'hidden' }} keyline />
          <div className="hm-sold-team">{team?.name ?? 'Sold'}</div>
        </div>
        <div className="hm-sold-plaque" style={{ left: '42vw', top: '15vh', opacity: plaqueOn, transform: `translateY(${plaqueY}px)` }}>
          {priceBlock}
        </div>
        <div
          style={{
            position: 'absolute',
            left: '56vw',
            right: 0,
            bottom: 0,
            height: '34vh',
            background: 'linear-gradient(180deg, transparent 0, rgba(10,16,13,0.82) 30%, rgba(10,16,13,0.92) 100%)',
            maskImage: 'linear-gradient(90deg, transparent 0, #000 12%)',
            WebkitMaskImage: 'linear-gradient(90deg, transparent 0, #000 12%)',
          }}
        />
        {restNameK > 0 && (
          <div className="hm-name" style={{ left: restLeft, right: '2vw', opacity: restNameK }}>
            {posShort(event.player.position) && <div className="hm-label hm-pos">{posShort(event.player.position)}</div>}
            {first && <div className="hm-first">{first}</div>}
            <div className="hm-surname" style={{ ['--hm-k' as string]: nameScale(last, true) } as React.CSSProperties}>
              {last}
            </div>
          </div>
        )}
        <div className="hm-sold-name" style={{ left: revealLeft, top: revealTop, right: '2vw', opacity: nameOn }}>
          {first && <div className="hm-first">{first}</div>}
          <div className="hm-surname" style={{ ['--hm-k' as string]: nameScale(last, true) } as React.CSSProperties}>
            {last}
          </div>
        </div>
        {crestLayer}
        {gavelFlash}
      </div>
    </div>
  );
};

export default HammerSoldCeremony;
