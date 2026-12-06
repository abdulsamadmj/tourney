import './theme.css';
import type { AuctionExperience } from '../types';
import { DeadlineStage } from './Stage';
import { DeadlineBidFlash } from './BidFlash';
import { DeadlineSoldCeremony } from './SoldCeremony';
import { DeadlineUnsoldStamp } from './UnsoldStamp';
import { DeadlineNominatedIntro } from './NominatedIntro';
import { deadlineSfx } from './sfx';
import { deadlineRounds } from './rounds';
import { deadlineWrapped } from './wrapped';
import { deadlineTournament } from './tournament';

/** Deadline Day: the default theme. Transfer-deadline broadcast package (DIRECTIONS.md section 4). */
const deadlineDay: AuctionExperience = {
  meta: {
    id: 'deadline-day',
    name: 'Deadline Day',
    tagline: 'The window shuts in thirty seconds.',
    swatches: ['#0A0E1F', '#E9F425', '#FF4B1F', '#F4F6FF'],
    order: 1,
    colorScheme: 'dark',
    isDefault: true,
    fonts: [
      'https://fonts.googleapis.com/css2?family=Sofia+Sans+Extra+Condensed:ital,wght@0,700;0,800;0,900;1,700;1,800;1,900&family=Sofia+Sans:wght@400;500;700&family=Azeret+Mono:wght@500;700&display=swap',
    ],
  },
  Stage: DeadlineStage,
  BidFlash: DeadlineBidFlash,
  SoldCeremony: DeadlineSoldCeremony,
  UnsoldStamp: DeadlineUnsoldStamp,
  NominatedIntro: DeadlineNominatedIntro,
  sfx: deadlineSfx,
  rounds: deadlineRounds,
  wrapped: deadlineWrapped,
  tournament: deadlineTournament,
};

export default deadlineDay;
