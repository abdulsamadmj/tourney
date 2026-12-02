import './theme.css';
import type { AuctionExperience } from '../types';
import { BaselineStage } from './Stage';
import { BaselineBidFlash, BaselineNominatedIntro, BaselineSoldCeremony, BaselineUnsoldStamp } from './Overlays';

/**
 * Placeholder experience that proves the plumbing. Hidden from the switcher as soon as
 * any real experience exists; always reachable with ?theme=baseline.
 */
const baseline: AuctionExperience = {
  meta: {
    id: 'baseline',
    name: 'Baseline',
    tagline: 'Plumbing test stage.',
    swatches: ['#111317', '#4ade80', '#38bdf8', '#f2f4f7'],
    order: 99,
    colorScheme: 'dark',
    hidden: true,
  },
  Stage: BaselineStage,
  BidFlash: BaselineBidFlash,
  SoldCeremony: BaselineSoldCeremony,
  UnsoldStamp: BaselineUnsoldStamp,
  NominatedIntro: BaselineNominatedIntro,
};

export default baseline;
