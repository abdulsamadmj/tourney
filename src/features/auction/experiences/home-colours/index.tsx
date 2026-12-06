import './theme.css';
import type { AuctionExperience } from '../types';
import { HomeStage } from './Stage';
import { HomeBidFlash } from './BidFlash';
import { HomeSoldCeremony } from './SoldCeremony';
import { HomeUnsoldStamp } from './UnsoldStamp';
import { HomeNominatedIntro } from './NominatedIntro';
import { homeColoursSfx } from './sfx';
import { homeColoursRounds } from './rounds';
import { homeColoursWrapped } from './wrapped';
import { homeColoursTournament } from './tournament';

/** Home Colours: lead the bidding and the board turns your colour (DIRECTIONS_V2.md section 6). */
const homeColours: AuctionExperience = {
  meta: {
    id: 'home-colours',
    name: 'Home Colours',
    tagline: 'Lead the bidding and the board turns your colour.',
    swatches: ['#181716', '#FFFFFF', '#32312F', '#EF4444'],
    order: 13,
    colorScheme: 'dark',
    fonts: ['https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;700;800;900&family=Geist+Mono:wght@500;700&display=swap'],
  },
  Stage: HomeStage,
  BidFlash: HomeBidFlash,
  SoldCeremony: HomeSoldCeremony,
  UnsoldStamp: HomeUnsoldStamp,
  NominatedIntro: HomeNominatedIntro,
  sfx: homeColoursSfx,
  rounds: homeColoursRounds,
  wrapped: homeColoursWrapped,
  tournament: homeColoursTournament,
};

export default homeColours;
