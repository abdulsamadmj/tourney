import './theme.css';
import type { AuctionExperience } from '../types';
import { HammerStage } from './Stage';
import { HammerBidFlash } from './BidFlash';
import { HammerSoldCeremony } from './SoldCeremony';
import { HammerUnsoldStamp } from './UnsoldStamp';
import { HammerNominatedIntro } from './NominatedIntro';
import { hammerSfx } from './sfx';
import { hammerRounds } from './rounds';
import { hammerWrapped } from './wrapped';
import { hammerTournament } from './tournament';

/**
 * Hammer Price: the 3D track (docs/design/HAMMER_3D.md). A saleroom rostrum at night with a
 * lathe-turned gavel that taps on every bid and strikes on every sale. This module stays light:
 * the three.js scene is a lazy chunk loaded by the Stage only while this theme is active.
 */
const hammer: AuctionExperience = {
  meta: {
    id: 'hammer',
    name: 'Hammer Price',
    tagline: 'Going once. Going twice.',
    swatches: ['#0A100D', '#E8AB3B', '#1F5A3F', '#F5EFE2'],
    order: 9,
    colorScheme: 'dark',
    fonts: [
      'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@700;800&family=Barlow:wght@400;500;700&family=Fraunces:ital,wght@1,600&family=IBM+Plex+Mono:wght@500;700&display=swap',
    ],
  },
  Stage: HammerStage,
  BidFlash: HammerBidFlash,
  SoldCeremony: HammerSoldCeremony,
  UnsoldStamp: HammerUnsoldStamp,
  NominatedIntro: HammerNominatedIntro,
  sfx: hammerSfx,
  rounds: hammerRounds,
  wrapped: hammerWrapped,
  tournament: hammerTournament,
};

export default hammer;
