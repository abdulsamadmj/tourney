import './theme.css';
import type { AuctionExperience } from '../types';
import { KitStage } from './Stage';
import { KitBidFlash } from './BidFlash';
import { KitSoldCeremony } from './SoldCeremony';
import { KitUnsoldStamp } from './UnsoldStamp';
import { KitNominatedIntro } from './NominatedIntro';
import { kitLaunchSfx } from './sfx';
import { kitLaunchRounds } from './rounds';
import { kitLaunchWrapped } from './wrapped';
import { kitLaunchTournament } from './tournament';

/** Kit Launch: a studio-white campaign poster. One photo, one number, one colour (DIRECTIONS_V2.md section 5). */
const kitLaunch: AuctionExperience = {
  meta: {
    id: 'kit-launch',
    name: 'Kit Launch',
    tagline: 'One photo, one number, one colour.',
    swatches: ['#EFF4F5', '#142BF5', '#0D0E16', '#F20D42'],
    order: 12,
    colorScheme: 'light',
    fonts: [
      'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wdth,wght@12..96,75..100,400..800&family=Spline+Sans+Mono:wght@500;700&display=swap',
    ],
  },
  Stage: KitStage,
  BidFlash: KitBidFlash,
  SoldCeremony: KitSoldCeremony,
  UnsoldStamp: KitUnsoldStamp,
  NominatedIntro: KitNominatedIntro,
  sfx: kitLaunchSfx,
  rounds: kitLaunchRounds,
  wrapped: kitLaunchWrapped,
  tournament: kitLaunchTournament,
};

export default kitLaunch;
