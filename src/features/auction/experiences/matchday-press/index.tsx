import './theme.css';
import type { AuctionExperience } from '../types';
import { PressStage } from './Stage';
import { PressBidFlash } from './BidFlash';
import { PressSoldCeremony } from './SoldCeremony';
import { PressUnsoldStamp } from './UnsoldStamp';
import { PressNominatedIntro } from './NominatedIntro';
import { matchdayPressSfx } from './sfx';
import { pressRounds } from './rounds';
import { pressWrapped } from './wrapped';
import { pressTournament } from './tournament';

/**
 * Matchday Press: a two-colour printed programme, cut down to the data: bid, leader, clock,
 * player, the ledger and the purses. Every sale is a sticker pressed into the club's album page.
 */
const matchdayPress: AuctionExperience = {
  meta: {
    id: 'matchday-press',
    name: 'Matchday Press',
    tagline: 'A two-colour programme, printed while you watch.',
    swatches: ['#F1EBDD', '#F14122', '#096071', '#16130F'],
    order: 3,
    colorScheme: 'light',
    fonts: [
      'https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,100..900&family=DM+Mono:wght@400;500&family=Instrument+Serif:ital@0;1&display=swap',
    ],
  },
  Stage: PressStage,
  BidFlash: PressBidFlash,
  SoldCeremony: PressSoldCeremony,
  UnsoldStamp: PressUnsoldStamp,
  NominatedIntro: PressNominatedIntro,
  sfx: matchdayPressSfx,
  rounds: pressRounds,
  wrapped: pressWrapped,
  tournament: pressTournament,
};

export default matchdayPress;
