import './theme.css';
import type { AuctionExperience } from '../types';
import { TinkerStage } from './Stage';
import { TinkerBidFlash } from './BidFlash';
import { TinkerSoldCeremony } from './SoldCeremony';
import { TinkerUnsoldStamp } from './UnsoldStamp';
import { TinkerNominatedIntro } from './NominatedIntro';
import { tinkerSfx } from './sfx';
import { tinkerRounds } from './rounds';
import { tinkerWrapped } from './wrapped';
import { tinkerTournament } from './tournament';

/** TinkerHub × TinkerSpace v2: one sheet, three islands (LIGHT). Spec: docs/design/TINKER_V2.md. */
const tinker: AuctionExperience = {
  meta: {
    id: 'tinker',
    name: 'TinkerHub × TinkerSpace',
    tagline: 'Room for every bid.',
    swatches: ['#FFFFFF', '#000000', '#FFE816', '#F79CFF'],
    order: 5,
    colorScheme: 'light',
    fonts: [
      'https://fonts.googleapis.com/css2?family=Anton&family=Instrument+Sans:ital,wght@0,400;0,500;0,600;1,500&family=JetBrains+Mono:wght@500;700;800&display=swap',
    ],
  },
  Stage: TinkerStage,
  BidFlash: TinkerBidFlash,
  SoldCeremony: TinkerSoldCeremony,
  UnsoldStamp: TinkerUnsoldStamp,
  NominatedIntro: TinkerNominatedIntro,
  sfx: tinkerSfx,
  rounds: tinkerRounds,
  wrapped: tinkerWrapped,
  tournament: tinkerTournament,
};

export default tinker;
