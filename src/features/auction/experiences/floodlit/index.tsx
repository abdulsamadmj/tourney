import './theme.css';
import type { AuctionExperience } from '../types';
import { FloodlitStage } from './Stage';
import { FloodlitBidFlash } from './BidFlash';
import { FloodlitSoldCeremony } from './SoldCeremony';
import { FloodlitUnsoldStamp } from './UnsoldStamp';
import { FloodlitNominatedIntro } from './NominatedIntro';
import { floodlitSfx } from './sfx';

/** Floodlit: a night match from the stand; light is the only decoration (DIRECTIONS_V2.md section 3). */
const floodlit: AuctionExperience = {
  meta: {
    id: 'floodlit',
    name: 'Floodlit',
    tagline: 'Night match. Every bid is lit from the gantry.',
    swatches: ['#081209', '#FFF4C2', '#E5EBE6', '#FF513D'],
    order: 10,
    colorScheme: 'dark',
    fonts: [
      'https://fonts.googleapis.com/css2?family=Red+Hat+Display:wght@500;800;900&family=Red+Hat+Text:wght@400;500;700&family=Red+Hat+Mono:wght@500;700&display=swap',
    ],
  },
  Stage: FloodlitStage,
  BidFlash: FloodlitBidFlash,
  SoldCeremony: FloodlitSoldCeremony,
  UnsoldStamp: FloodlitUnsoldStamp,
  NominatedIntro: FloodlitNominatedIntro,
  sfx: floodlitSfx,
};

export default floodlit;
