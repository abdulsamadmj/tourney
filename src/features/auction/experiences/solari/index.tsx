import './theme.css';
import type { AuctionExperience } from '../types';
import { SolariStage } from './Stage';
import { SolariBidFlash } from './BidFlash';
import { SolariSoldCeremony } from './SoldCeremony';
import { SolariNominatedIntro, SolariUnsoldStamp } from './Overlays';

const solari: AuctionExperience = {
  meta: {
    id: 'solari',
    hidden: true, // retired from the switcher (owner feedback 2026-12-02); still reachable via ?theme=solari
    name: 'Solari',
    tagline: 'The transfer board at the end of the concourse.',
    swatches: ['#0C0B09', '#FFC20A', '#F2EBDD', '#1C1A16'],
    order: 2,
    colorScheme: 'dark',
    fonts: [
      'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;600;700&family=Barlow:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap',
    ],
  },
  Stage: SolariStage,
  BidFlash: SolariBidFlash,
  SoldCeremony: SolariSoldCeremony,
  UnsoldStamp: SolariUnsoldStamp,
  NominatedIntro: SolariNominatedIntro,
};

export default solari;
