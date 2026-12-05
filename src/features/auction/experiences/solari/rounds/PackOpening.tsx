import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import type { PlayerPosition } from '@/types/database.types';
import type { PackOpeningProps } from '../../../rounds/contract';
import { packAtLeast, packPlan, PACK_STEPS, type PackStep } from '../../../rounds/timing';
import { setRoundsBusy } from '../../../rounds/busy';
import { POS_SHORT, POS_WORD, useViewport } from '../../../rounds/shared';
import { FlapRow, ReducedCtx, Silk, boardName } from '../Flap';
import { AMBER, Crest, fillOf, splitName, teamInk } from '../parts';
import { preloadSolariSamples } from '../sfx';
import { Louvre } from './Louvre';
import { playSolariPack } from './sfx';
import { boardSurname, fitTiles, settle } from './util';
import './rounds.css';
import { stageClearTimeout, stageTimeout } from '../../../live/stageClock';

const DARK = '#0C0B09';

/**
 * Solari pack opening: the departures board takes one pick (~5.4 s, the shared packPlan beats).
 * drop      the board turns over to an empty row: RANDOMISER, blank tiles
 * charge    every drum hunts: the passenger and destination tiles clatter through letters
 * position  the platform sign lands in amber: the position (DEF / DEFENDER)
 * flood     the destination lands, tiles in the team's colours, crest tile
 * flip      the passenger's surname lands letter by letter, the photo turns over slat by slat
 * land      STATUS flips to NOW BOARDING (amber) with the station chime; onDone at the end.
 * Phone: the same board stacked for a 390 px screen, with vibration. Reduced motion: no hunting,
 * each beat lands as a cross-fade.
 */
/** Columns landed so far: 0 while off, then one more every `ms` up to `len`. */
function useLock(on: boolean, len: number, ms: number): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) {
      setN(0);
      return;
    }
    setN(1);
    const id = window.setInterval(() => setN(x => Math.min(len, x + 1)), ms);
    return () => window.clearInterval(id);
  }, [on, len, ms]);
  return on ? n : 0;
}

export const SolariPackOpening: React.FC<PackOpeningProps> = ({ pick, player, team, variant, label, reducedMotion: reduced, sound, onDone }) => {
  const [step, setStep] = useState<PackStep>('drop');
  const [leaving, setLeaving] = useState(false);
  const [frame, setFrame] = useState(0);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const key = `${pick.seq}@${pick.at}`;
  const { w: vw, h: vh } = useViewport();
  const phone = variant === 'phone';

  useEffect(preloadSolariSamples, []);

  useEffect(() => {
    const plan = packPlan(reduced);
    setRoundsBusy(`sf-po:${key}`, true);
    setStep('drop');
    setLeaving(false);
    const timers = PACK_STEPS.slice(1).map(s => stageTimeout(() => setStep(s), plan.at[s]));
    timers.push(stageTimeout(() => setLeaving(true), plan.end - 260));
    timers.push(
      stageTimeout(() => {
        setRoundsBusy(`sf-po:${key}`, false);
        doneRef.current?.();
      }, plan.end)
    );
    return () => {
      timers.forEach(t => stageClearTimeout(t));
      setRoundsBusy(`sf-po:${key}`, false);
    };
  }, [key, reduced]);

  useEffect(() => {
    playSolariPack(step, key, { sound, vibrate: phone });
  }, [step, key, sound, phone]);

  const posKnown = packAtLeast(step, 'position');
  const teamKnown = packAtLeast(step, 'flood');
  const flipped = packAtLeast(step, 'flip');
  const landed = packAtLeast(step, 'land');
  const pos = (player.position ?? 'ALL_ROUNDER') as PlayerPosition;
  const { first } = splitName(player.full_name);
  const surname = boardSurname(player.full_name, 13);
  const dest = boardName(team.name).slice(0, 16);
  const fill = fillOf(team);
  const ink = teamInk(team);

  // The drums hunt from the charge; at its beat each row settles column by column, left to right.
  const surLock = useLock(flipped && !reduced, surname.length, 62);
  const destLock = useLock(teamKnown && !reduced, dest.length, 45);
  const hunting = !reduced && packAtLeast(step, 'charge') && (surLock < surname.length || destLock < dest.length);
  useEffect(() => {
    if (!hunting) return;
    const id = window.setInterval(() => setFrame(f => f + 1), 150);
    return () => window.clearInterval(id);
  }, [hunting]);

  const started = packAtLeast(step, 'charge');
  const surnameText = reduced ? (flipped ? surname : '') : started ? settle(surname, surLock, frame) : '';
  const destText = reduced ? (teamKnown ? dest : '') : started ? settle(dest, destLock, frame + 50) : '';
  const status = landed ? 'NOW BOARDING' : teamKnown ? 'CALLING' : 'DRAWING';
  const firstLine = player.nickname ? `“${player.nickname}”` : first;

  // ------------------------------------------------------------ sizes (px, from the viewport)
  const u = vh / 100;
  let s: { pad: number; head: number; plat: number; sur: number; dest: number; status: number; first: number; photoW: number; photoH: number; colW: number };
  if (phone) {
    const pad = 16;
    const colW = vw - pad * 2;
    s = {
      pad,
      colW,
      head: Math.min(3.4 * u, fitTiles(colW * 0.56, 10, 40)),
      plat: Math.min(6.4 * u, 54),
      first: Math.min(3.4 * u, 30),
      sur: fitTiles(colW, surname.length, 9.5 * u),
      dest: fitTiles(colW, dest.length, 5 * u, 1.3),
      status: fitTiles(colW * 0.98, 12, 5.4 * u),
      photoW: colW,
      photoH: Math.round(vh * 0.27),
    };
  } else {
    const pad = Math.round(2.6 * vw / 100);
    const photoH = Math.round(vh * 0.64);
    const photoW = Math.round(Math.min(photoH * 0.8, vw * 0.32));
    const colW = vw - pad * 3 - photoW;
    s = {
      pad,
      colW,
      head: Math.min(4.6 * u, 56),
      plat: Math.min(10 * u, 120),
      first: Math.min(5.4 * u, 64),
      sur: fitTiles(colW, surname.length, 19 * u),
      dest: fitTiles(colW, dest.length, 9 * u, 1.3),
      status: Math.min(7 * u, 84),
      photoW,
      photoH,
    };
  }

  const platform = (
    <div className="sfr-plat">
      <Silk style={{ fontSize: phone ? 13 : Math.max(14, 2.1 * u) }}>Platform</Silk>
      <div className="sfr-plat-row">
        <span style={{ fontSize: s.plat }}>
          <FlapRow text={posKnown ? POS_SHORT[pos] : ''} length={POS_SHORT[pos].length} stagger={50} weight={7} landedBg={AMBER} landedInk={DARK} label={POS_WORD[pos]} />
        </span>
        <motion.span
          className="sf-plain sfr-plat-word"
          style={{ fontSize: s.plat * 0.42 }}
          initial={false}
          animate={{ opacity: posKnown ? 1 : 0 }}
          transition={{ duration: 0.12, delay: posKnown && !reduced ? 0.25 : 0, ease: 'linear' }}
        >
          {POS_WORD[pos]}
        </motion.span>
      </div>
    </div>
  );

  const passenger = (
    <div className="sfr-pass">
      <Silk style={{ fontSize: phone ? 13 : Math.max(14, 2.1 * u) }}>Passenger</Silk>
      <motion.span
        className="sf-plain sfr-first"
        style={{ fontSize: s.first, minHeight: s.first }}
        initial={false}
        animate={{ opacity: flipped && firstLine ? 1 : 0 }}
        transition={{ duration: 0.12, delay: flipped && !reduced ? 0.45 : 0, ease: 'linear' }}
      >
        {firstLine || ' '}
      </motion.span>
      <span style={{ fontSize: s.sur }}>
        <FlapRow text={surnameText} length={surname.length} stagger={0} steps={3} weight={7} label={player.full_name} />
      </span>
    </div>
  );

  const destination = (
    <div className="sfr-dest">
      <Silk style={{ fontSize: phone ? 13 : Math.max(14, 2.1 * u) }}>Destination</Silk>
      <span className="sfr-dest-row" style={{ fontSize: s.dest }}>
        <span className="sfr-crest-slot" data-on={teamKnown ? '' : undefined}>
          <Crest team={team} />
        </span>
        <FlapRow
          text={destText}
          length={dest.length}
          stagger={0}
          steps={3}
          weight={7}
          landedBg={teamKnown ? fill : undefined}
          landedInk={teamKnown ? ink : undefined}
          label={team.name}
        />
      </span>
    </div>
  );

  const statusRow = (
    <div className="sfr-status">
      <Silk style={{ fontSize: phone ? 13 : Math.max(14, 2.1 * u) }}>Status</Silk>
      <span style={{ fontSize: s.status }}>
        <FlapRow
          text={status}
          length={12}
          stagger={30}
          steps={4}
          weight={7}
          ink={teamKnown && !landed ? AMBER : 'var(--ink)'}
          landedBg={landed ? AMBER : undefined}
          landedInk={landed ? DARK : undefined}
          label={landed ? `Now boarding: ${player.full_name} to ${team.name}` : status}
        />
      </span>
      {!phone && (
        <motion.span
          className="sfr-status-to"
          style={{ fontSize: s.status * 0.8 }}
          initial={false}
          animate={{ opacity: landed ? 1 : 0 }}
          transition={{ duration: 0.12, delay: landed && !reduced ? 0.5 : 0, ease: 'linear' }}
        >
          <span className="sf-plain" style={{ color: AMBER }}>→</span>
          <Crest team={team} />
          <span className="sf-plain">{boardName(team.name)}</span>
        </motion.span>
      )}
    </div>
  );

  const header = (
    <header className="sfr-head" style={{ padding: phone ? `12px ${s.pad}px` : `0 ${s.pad}px` }}>
      <span style={{ fontSize: s.head }}>
        <FlapRow text="RANDOMISER" length={10} stagger={35} steps={4} weight={7} ink={AMBER} label="Randomiser" />
      </span>
      {label && (
        <span className="sf-plain sfr-head-label" style={{ fontSize: phone ? 14 : Math.max(16, 3 * u) }}>
          {label}
        </span>
      )}
    </header>
  );

  return (
    <ReducedCtx.Provider value={reduced}>
      <motion.div
        className="sfr-show sf-root"
        data-variant={variant}
        data-step={step}
        data-pack-opening=""
        initial={{ opacity: 0 }}
        animate={{ opacity: leaving ? 0 : 1 }}
        transition={{ duration: leaving ? 0.22 : 0.12, ease: 'linear' }}
        role="dialog"
        aria-label={`Pack opened: ${player.full_name} to ${team.name}`}
        aria-live="polite"
      >
        {header}
        <div className="sf-dbl" />
        {phone ? (
          <main className="sfr-po-phone" style={{ padding: `${Math.round(1.6 * u)}px ${s.pad}px` }}>
            {platform}
            <Louvre player={player} open={flipped} reduced={reduced} slats={6} className="sfr-po-photo" style={{ width: s.photoW, height: s.photoH }} />
            {passenger}
            {destination}
          </main>
        ) : (
          <main className="sfr-po-main" style={{ padding: `${Math.round(4 * u)}px ${s.pad}px`, columnGap: s.pad }}>
            <Louvre player={player} open={flipped} reduced={reduced} slats={9} className="sfr-po-photo" style={{ width: s.photoW, height: s.photoH }} />
            <div className="sfr-po-col" style={{ width: s.colW }}>
              {platform}
              {passenger}
              <div className="sf-dbl" />
              {destination}
            </div>
          </main>
        )}
        <div className="sf-dbl" />
        <footer className="sfr-foot" style={{ padding: phone ? `${Math.round(1.6 * u)}px ${s.pad}px ${Math.round(2.4 * u)}px` : `0 ${s.pad}px` }} data-landed={landed ? '' : undefined}>
          {statusRow}
        </footer>
      </motion.div>
    </ReducedCtx.Provider>
  );
};

export default SolariPackOpening;
