import './theme.css';
import type { AuctionExperience } from '../types';
import { KnockoutStage } from './Stage';
import { KnockoutBidFlash } from './BidFlash';
import { KnockoutSoldCeremony } from './SoldCeremony';
import { KnockoutUnsoldStamp } from './UnsoldStamp';
import { KnockoutNominatedIntro } from './NominatedIntro';

/** Knockout: arcade versus-screen graphics. Every bid lands like a hit. (docs/design/DIRECTIONS.md section 5) */
const knockout: AuctionExperience = {
  meta: {
    id: 'knockout',
    hidden: true, // retired from the switcher (owner feedback 2026-12-02); still reachable via ?theme=knockout
    name: 'Knockout',
    tagline: 'Every bid lands like a hit.',
    swatches: ['#0A0A0C', '#FF2E9D', '#81FF1A', '#FFFFFF'],
    order: 4,
    colorScheme: 'dark',
    fonts: [
      'https://fonts.googleapis.com/css2?family=Bowlby+One&family=Schibsted+Grotesk:wght@400;600;800&family=Space+Mono:wght@700&display=swap',
    ],
  },
  Stage: KnockoutStage,
  BidFlash: KnockoutBidFlash,
  SoldCeremony: KnockoutSoldCeremony,
  UnsoldStamp: KnockoutUnsoldStamp,
  NominatedIntro: KnockoutNominatedIntro,
};

export default knockout;
