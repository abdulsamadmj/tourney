import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import type { OverlayProps, SoldEvent } from '../types';
import { walletLeft } from '../../live';
import { FlapRow, ReducedCtx, Silk, boardName, later, tilesEm, useBox } from './Flap';
import { AMBER, Crest, Photo, fillOf, teamInk } from './parts';
import { stageClearTimeout, stageTimeout } from '../../live/stageClock';

/**
 * SOLD: the board turns over to one display. Player (photo + name), team (crest + name on tiles
 * that take the team colour as they land), the price in amber flaps (the largest thing, landed by
 * ~0.9s and held still to 4.4s), and the team's purse left. Nothing else. Skippable (host).
 */

const T = { sold: 0, price: 200, name: 500, team: 800, purse: 1300, done: 4400 };

export const SolariSoldCeremony: React.FC<OverlayProps<SoldEvent>> = ({ event, live, onDone, reducedMotion, compact }) => {
  const { player, team, price } = event;
  const [t, setT] = useState(reducedMotion ? T.purse : 0);

  useEffect(() => {
    const d = stageTimeout(onDone, T.done);
    if (reducedMotion) return () => stageClearTimeout(d);
    const cancels = [T.price, T.name, T.team, T.purse].map(m => later(m, () => setT(m)));
    return () => {
      cancels.forEach(c => c());
      stageClearTimeout(d);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [ref, box] = useBox<HTMLDivElement>();
  const W = box.w;
  const H = box.h;
  const portrait = H > W * 1.05;
  const showPhoto = !compact && H > 300;

  const buyer = team ? live.teamsById[team.id] ?? team : null;
  const left = buyer ? walletLeft(buyer) : null;
  const teamName = boardName(team?.name ?? 'UNKNOWN');
  const priceStr = String(Math.max(0, Math.round(price)));

  const pad = Math.max(16, Math.min(W, H) * 0.05);
  const photoW = showPhoto ? (portrait ? W - pad * 2 : Math.min(W * 0.36, H * 0.72)) : 0;
  const photoH = showPhoto ? (portrait ? H * 0.3 : photoW * 1.25) : 0;
  const colW = portrait || !showPhoto ? W - pad * 2 : W - pad * 3 - photoW;
  const colH = portrait ? H - pad * 3 - photoH : H - pad * 2;

  // price is the largest element; then the name; then the team row
  const priceF = Math.min(colH * (portrait ? 0.34 : 0.4), colW / (tilesEm(Math.max(3, priceStr.length)) + 0.9));
  const nameF = Math.min(priceF * 0.36, colW / (player.full_name.length * 0.5));
  const teamF = Math.min(priceF * 0.34, colW / (tilesEm(Array.from(teamName).length) + 1.4));
  const l3 = Math.max(14, Math.min(W, H) * 0.028);

  const content = (
    <div className="flex flex-col justify-center min-w-0" style={{ width: colW, gap: Math.max(10, colH * 0.04) }}>
      <Silk style={{ color: AMBER, fontSize: l3 }}>Sold</Silk>
      <span className="inline-flex items-end" style={{ fontSize: priceF, gap: '0.12em' }}>
        {t >= T.price ? (
          <FlapRow text={priceStr} length={priceStr.length} kind="digits" from={'0'.repeat(priceStr.length)} stagger={-30} ink={AMBER} weight={7} label={`${price} tokens`} />
        ) : (
          <FlapRow text="" length={priceStr.length} label="" />
        )}
        <span className="sf-label" style={{ fontSize: Math.max(12, priceF * 0.11), paddingBottom: '0.6em' }}>
          Tkn
        </span>
      </span>
      <motion.span
        className="sf-plain"
        style={{ fontSize: nameF, fontWeight: 700, color: 'var(--ink)' }}
        initial={false}
        animate={{ opacity: t >= T.name ? 1 : 0 }}
        transition={{ duration: 0.12, ease: 'linear' }}
      >
        {player.full_name}
      </motion.span>
      <span className="flex items-center" style={{ fontSize: teamF, gap: '0.3em' }}>
        {team && t >= T.team ? <Crest team={team} /> : <span style={{ width: '1em', height: '1em', display: 'inline-block' }} />}
        <FlapRow
          text={t >= T.team ? teamName : ''}
          length={Array.from(teamName).length}
          stagger={35}
          steps={0}
          weight={7}
          landedBg={team ? fillOf(team) : undefined}
          landedInk={team ? teamInk(team) : undefined}
          label={team?.name ?? ''}
        />
      </span>
      {left != null && (
        <motion.span
          className="flex items-baseline"
          style={{ gap: '0.6em' }}
          initial={false}
          animate={{ opacity: t >= T.purse ? 1 : 0 }}
          transition={{ duration: 0.12, ease: 'linear' }}
        >
          <span className="sf-plain" style={{ fontSize: l3 * 1.1, color: 'var(--ink)' }}>{left}</span>
          <Silk style={{ fontSize: l3 * 0.8 }}>Tkn left</Silk>
        </motion.span>
      )}
    </div>
  );

  return (
    <ReducedCtx.Provider value={reducedMotion}>
      <motion.div
        className="sf-ov sf-root sf-board"
        initial={{ opacity: reducedMotion ? 0 : 1 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: 0.12, ease: 'linear' } }}
        transition={{ duration: 0.15, ease: 'linear' }}
        style={{ cursor: 'pointer' }}
      >
        <div ref={ref} className={`absolute inset-0 flex ${portrait ? 'flex-col' : 'flex-row'} items-center justify-center`} style={{ padding: pad, gap: pad }}>
          {W > 0 && (
            <>
              {showPhoto && (
                <div className="shrink-0" style={{ width: photoW, height: photoH }}>
                  <Photo player={player} reduced={reducedMotion} style={{ width: '100%', height: '100%' }} />
                </div>
              )}
              {content}
            </>
          )}
        </div>
      </motion.div>
    </ReducedCtx.Provider>
  );
};
