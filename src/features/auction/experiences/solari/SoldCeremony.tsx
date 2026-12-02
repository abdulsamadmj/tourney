import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import type { OverlayProps, SoldEvent } from '../types';
import { FlapRow, ReducedCtx, Silk, boardName, later, tilesEm, useBox } from './Flap';
import { AMBER, Crest, Photo, fillOf, teamInk, two, useIsPhone } from './parts';

/**
 * SOLD (spec 2, retimed after review): 0-400 the Stage flips every tile blank in a wave; 400 the
 * board becomes one display; 400-900 SOLD; 900-1500 the player's name; 1500-2100 the team
 * name on tiles that take the team colour as they land; 2100-2600 the price flips up from 0 on
 * the SOLD row at SOLD size; as it lands, every blank tile on the board turns over once in a
 * diagonal wave (the mechanical payoff). The settled board holds until 4500.
 */

const T = { board: 400, name: 900, team: 1500, price: 2100, land: 2600, done: 4500 };

function fit(rowW: number, f: number) {
  return Math.max(1, Math.floor((rowW + 0.07 * f) / (0.71 * f)));
}

export const SolariSoldCeremony: React.FC<OverlayProps<SoldEvent>> = ({ event, live, onDone, reducedMotion, compact }) => {
  const phone = useIsPhone() || Boolean(compact);
  const { player, team, price } = event;
  const [t, setT] = useState(reducedMotion ? T.land + 1 : 0);

  useEffect(() => {
    const d = window.setTimeout(onDone, T.done);
    if (reducedMotion) return () => window.clearTimeout(d);
    const cancels = [T.board, T.name, T.team, T.price, T.land].map(m => later(m, () => setT(m)));
    return () => {
      cancels.forEach(c => c());
      window.clearTimeout(d);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [ref, box] = useBox<HTMLDivElement>();
  const on = t >= T.board;

  // ----- geometry: the stage's main area (budgets stay visible below on the projector)
  const [region, setRegion] = useState<{ top: number; bottom: number } | null>(null);
  useEffect(() => {
    if (phone) return;
    const read = () => {
      const m = document.querySelector<HTMLElement>('[data-sf-main]');
      if (m) {
        const r = m.getBoundingClientRect();
        setRegion({ top: r.top, bottom: window.innerHeight - r.bottom });
      }
    };
    read();
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, [phone]);

  const pad = phone ? 16 : Math.round(box.w * 0.025);
  const innerW = Math.max(0, box.w - pad * 2);
  const innerH = Math.max(0, box.h - pad * 2);
  const showPhoto = !compact && Boolean(player);
  const photoH = phone ? innerH * 0.28 : innerH * 0.92;
  const photoW = showPhoto ? photoH * 0.8 : 0;
  const gap = phone ? 14 : box.w * 0.022;
  const rowsW = phone ? innerW : innerW - photoW - gap;
  const rowsH = phone ? innerH - (showPhoto ? photoH + gap : 0) : innerH;

  const fullName = player.full_name.toUpperCase();
  const teamName = boardName(team?.name ?? 'UNKNOWN');
  const priceStr = String(Math.max(0, Math.round(price)));
  const pLen = priceStr.length;
  const nameLen = Array.from(fullName).length;
  const teamLen = Array.from(teamName).length;

  // row A: SOLD ....... PRICE, one size; then the name and the team fill the rest
  const f1 = Math.min(rowsH * (phone ? 0.2 : 0.3), rowsW / tilesEm(4 + 1 + pLen + (phone ? 0 : 2)));
  const n1 = Math.max(4 + 1 + pLen, fit(rowsW, f1));
  const f2 = Math.min(rowsH * (phone ? 0.12 : 0.17), rowsW / tilesEm(nameLen));
  const n2 = fit(rowsW, f2);
  const f3 = Math.min(rowsH * (phone ? 0.11 : 0.16), rowsW / (tilesEm(teamLen) + 1.25));
  const n3 = fit(rowsW - f3 * 1.2, f3);

  const cascade = (row: number) => (t >= T.land && !reducedMotion ? { n: 1, delay: row * 70, step: 22 } : null);
  const fill = team ? fillOf(team) : 'var(--surface-2)';
  const ink = team ? teamInk(team) : 'var(--ink)';

  const board = (
    <div className="flex flex-col justify-center min-w-0" style={{ width: rowsW, gap: phone ? 12 : rowsH * 0.05 }}>
      <span className="flex items-baseline justify-between">
        <span className="flex items-baseline" style={{ gap: '1.4em' }}>
          <Silk style={{ color: 'var(--ink)' }}>Transfer</Silk>
          <Silk>{event.bidCount} bids</Silk>
          <Silk>{two(live.sold.length)} sold</Silk>
        </span>
        <Silk>Price · Tkn</Silk>
      </span>
      <div className="flex" style={{ fontSize: f1, gap: '0.07em' }}>
        <FlapRow text={on ? 'SOLD' : ''} length={4} stagger={90} ink={AMBER} weight={7} label="Sold" cascade={cascade(0)} />
        <FlapRow text="" length={n1 - 4 - pLen} cascade={cascade(0)} label="" />
        {t >= T.price ? (
          <FlapRow text={priceStr} length={pLen} kind="digits" from={'0'.repeat(pLen)} stagger={-25} ink={AMBER} weight={7} label={`${price} tokens`} />
        ) : (
          <FlapRow text="" length={pLen} label="" />
        )}
      </div>
      <div style={{ fontSize: f2 }}>
        <FlapRow text={t >= T.name ? fullName : ''} length={n2} stagger={40} steps={4} weight={6} label={player.full_name} cascade={cascade(1)} />
      </div>
      <div className="flex items-center" style={{ fontSize: f3, gap: '0.2em' }}>
        <span className="inline-flex shrink-0">
          {team && t >= T.team ? (
            <Crest team={team} />
          ) : (
            <span className="inline-block" style={{ width: '1em', height: '1em', background: 'var(--flap)', borderRadius: 2 }} />
          )}
        </span>
        <FlapRow
          text={t >= T.team ? teamName : ''}
          length={n3}
          stagger={40}
          steps={4}
          weight={7}
          landedBg={fill}
          landedInk={ink}
          label={team?.name ?? ''}
          cascade={cascade(2)}
        />
      </div>
    </div>
  );

  return (
    <ReducedCtx.Provider value={reducedMotion}>
      <motion.div
        className="sf-ov sf-root"
        initial={{ opacity: reducedMotion ? 0 : 1 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: 0.1, ease: 'linear' } }}
        transition={{ duration: 0.15, ease: 'linear' }}
      >
        <div
          className={`absolute left-0 right-0 ${on ? 'sf-board' : ''}`}
          style={{
            top: phone || compact ? 0 : region?.top ?? 0,
            bottom: phone || compact ? 0 : region?.bottom ?? 'calc(11vh + 4.8vh + 5px)',
            visibility: on ? 'visible' : 'hidden',
          }}
        >
          <div ref={ref} className={`absolute inset-0 flex ${phone ? 'flex-col' : 'flex-row'} items-center justify-center`} style={{ padding: pad, gap }}>
            {box.w > 0 && (
              <>
                {showPhoto && (
                  <div style={{ width: photoW, height: photoH }} className="shrink-0">
                    <Photo player={player} reduced={reducedMotion} style={{ width: '100%', height: '100%' }} />
                  </div>
                )}
                {board}
              </>
            )}
          </div>
        </div>
      </motion.div>
    </ReducedCtx.Provider>
  );
};
