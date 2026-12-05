/**
 * Malayalam commentary brain (docs/design/MALAYALAM_COMMENTARY.md): StoryEngine (facts and
 * talking points), CommentaryDirector (when to talk, what to say), the reviewed phrasebook and
 * price words, the clip inventory for the voice pipeline, the review sheet and a text preview.
 *
 * Driving it (per page, beside the intensity tracker):
 *
 *   const roster = buildRoster({ teams, players, settings, auctionPlayers, maxPrice, spoken });
 *   const story = new StoryEngine();
 *   const director = new CommentaryDirector(ML_PHRASEBOOK, roster);
 *   director.onCueDropped = serial => intensityStore.settleCue(serial, 'dropped');
 *
 *   // each batch of fresh events (after tracker.ingest):
 *   story.observe(live, fresh, now);
 *   const lines = director.onEvents(fresh, { now, intensity: tracker.state, cues: store.cuesFor(fresh), story, timerEndsAt: live.timerEndsAt });
 *   // every 250-500 ms while the auction runs (after tracker.advance):
 *   const more = director.tick({ now, intensity: tracker.state, cues: freshGapCues, story, timerEndsAt: live.timerEndsAt });
 *   // when the speech queue settles a line:
 *   director.settle(line, outcome, now); if (line.cueSerial) intensityStore.settleCue(line.cueSerial, outcome);
 */
export * from './types';
export * from './numbers.ml';
export * from './phrasebook';
export { ML_PHRASEBOOK } from './phrasebook.ml';
export * from './roster';
export * from './story';
export * from './director';
export * from './inventory';
export * from './demoInventory';
export * from './review';
export * from './preview';
export * from './prefetch';
export * from './runtime';
