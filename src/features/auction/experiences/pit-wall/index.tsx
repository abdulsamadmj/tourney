import './theme.css';
import type { AuctionExperience } from '../types';
import { PitWallStage } from './Stage';
import { PitWallBidFlash } from './BidFlash';
import { PitWallSoldCeremony } from './SoldCeremony';
import { PitWallUnsoldStamp } from './UnsoldStamp';
import { PitWallNominatedIntro } from './NominatedIntro';
import { pitWallSfx } from './sfx';
import { pitWallRounds } from './rounds';
import { pitWallWrapped } from './wrapped';
import { pitWallTournament } from './tournament';

/** Pit Wall: a timing tower and a telemetry bar (DIRECTIONS_V2.md section 4). */
const pitWall: AuctionExperience = {
  meta: {
    id: 'pit-wall',
    name: 'Pit Wall',
    tagline: 'The timing tower never lies.',
    swatches: ['#111213', '#FF2D1A', '#EEF2F6', '#26282C'],
    order: 11,
    colorScheme: 'dark',
    fonts: [
      'https://fonts.googleapis.com/css2?family=Saira:wdth,wght@75..125,500..900&family=Saira+Semi+Condensed:wght@500;600;700&family=JetBrains+Mono:wght@500;700;800&display=swap',
    ],
  },
  Stage: PitWallStage,
  BidFlash: PitWallBidFlash,
  SoldCeremony: PitWallSoldCeremony,
  UnsoldStamp: PitWallUnsoldStamp,
  NominatedIntro: PitWallNominatedIntro,
  sfx: pitWallSfx,
  rounds: pitWallRounds,
  wrapped: pitWallWrapped,
  tournament: pitWallTournament,
};

export default pitWall;
