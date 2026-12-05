/**
 * The Malayalam phrasebook (DRAFT for review): Shaiju Damodaran's register for a football-player
 * auction. Energetic, poetic, warm; short lines for hot moments; football imagery (kick-off,
 * injury time, hat-trick, half time, the final whistle).
 *
 * Every line here is rendered once, offline, in his voice, and nothing else is ever spoken, so:
 *  - Names never take a case suffix. A slot stands alone as its own part ("ടീം {team}!",
 *    "{player}!", "{price}!", "{org}...") or sits in the nominative inside a `perEntity` sentence
 *    ("ടീം {team} സ്വന്തമാക്കി!", "{org} എന്ന തട്ടകത്തിൽ നിന്ന്..."). Teams are "അവർ" (they)
 *    after their name part; no gendered pronoun anywhere.
 *  - Prices are always their own part ("{price}!"), from numbers.ml.ts.
 *  - No ratings, no statistics: facts only (positions, purses, who bid, organisations).
 *  - One "!" per line at most; ellipses for the quiet moments.
 *
 * Refs: `calm` for nominations, recaps and storylines; `rising` for bids and reactions;
 * `peak` for frenzy calls and the hammer after a war. The review sheet is generated from this file
 * (`node scripts/commentary-review.ts` → docs/commentary/phrasebook-review.md).
 */
import type { VoiceRef } from './types';
import type { LevelKey, Moment, Phrasebook, TagValue, Template } from './phrasebook';

type Row = [text: string, gloss: string, note?: string];

interface GroupOpts {
  tags?: Record<string, TagValue>;
  perEntity?: 'team' | 'player';
}

const templates: Template[] = [];

/** Add a group of variants: ids are `${prefix}.${n}` (1-based, stable as long as rows are appended). */
function group(prefix: string, moment: Moment, levels: LevelKey[], ref: VoiceRef, rows: Row[], opts: GroupOpts = {}) {
  rows.forEach(([text, gloss, note], i) => {
    templates.push({
      id: `${prefix}.${i + 1}`,
      moment,
      levels,
      ref,
      text: text.normalize('NFC'),
      gloss,
      ...(opts.perEntity ? { perEntity: opts.perEntity } : {}),
      ...(opts.tags ? { tags: opts.tags } : {}),
      ...(note ? { note } : {}),
    });
  });
}

const CALM: LevelKey[] = ['calm'];
const BUILDING: LevelKey[] = ['building'];
const HEATED: LevelKey[] = ['heated'];
const FRENZY: LevelKey[] = ['frenzy'];
const HUSH: LevelKey[] = ['hush'];
const HOT: LevelKey[] = ['heated', 'frenzy'];
const ANY: LevelKey[] = [];

/* ================================================================== standalone parts */

// Ids are fixed (the director picks these parts by id).
templates.push(
  { id: 'part.price.rising', moment: 'part.price', levels: ANY, ref: 'rising', text: '{price}!', gloss: '{price}!' },
  { id: 'part.price.peak', moment: 'part.price', levels: ANY, ref: 'peak', text: '{price}!', gloss: '{price}! (peak)' },
  { id: 'part.price.calm', moment: 'part.price', levels: ANY, ref: 'calm', text: '{price}...', gloss: '{price}...' },
  { id: 'part.team.calm', moment: 'part.team', levels: ANY, ref: 'calm', text: 'ടീം {team}...', gloss: 'Team {team}...' },
  { id: 'part.team.rising', moment: 'part.team', levels: ANY, ref: 'rising', text: 'ടീം {team}!', gloss: 'Team {team}!' },
  { id: 'part.team.peak', moment: 'part.team', levels: ANY, ref: 'peak', text: 'ടീം {team}!', gloss: 'Team {team}! (peak)' },
  { id: 'part.player.calm', moment: 'part.player', levels: ANY, ref: 'calm', text: '{player}...', gloss: '{player}...' },
  { id: 'part.player.rising', moment: 'part.player', levels: ANY, ref: 'rising', text: '{player}!', gloss: '{player}!' },
  { id: 'part.org.calm', moment: 'part.org', levels: ANY, ref: 'calm', text: '{org}...', gloss: '{org}...' }
);

/* ================================================================== nomination */

group('nominate.intro.calm', 'nominate.intro', CALM, 'calm', [
  ['അടുത്ത താരം ലേലത്തട്ടിലേക്ക്...', 'The next player steps onto the auction floor...'],
  ['ഇനി വരുന്നത്...', 'Coming up next...'],
  ['കണ്ണുകളെല്ലാം ലേലത്തട്ടിലേക്ക്...', 'All eyes on the auction floor...'],
  ['ഇതാ, അടുത്ത പേര്...', 'Here is the next name...'],
  ['നറുക്ക് വീണിരിക്കുന്നു...', 'The draw has been made...'],
  ['അടുത്ത അങ്കത്തിന് കളമൊരുങ്ങുന്നു...', 'The stage is set for the next battle...'],
  ['ലേലം തുടരുന്നു... അടുത്ത താരം...', 'The auction rolls on... the next player...'],
]);
group('nominate.intro.building', 'nominate.intro', BUILDING, 'rising', [
  ['അടുത്തത്!', 'Next!'],
  ['ഇതാ അടുത്ത താരം!', 'Here is the next player!'],
  ['വീണ്ടും ലേലത്തട്ടിൽ!', 'Back on the auction floor!'],
  ['അടുത്ത പോരാട്ടം!', 'The next fight!'],
]);
group('nominate.intro.heated', 'nominate.intro', HEATED, 'rising', [
  ['ആവേശം അടങ്ങുന്നില്ല!', 'The excitement will not settle!'],
  ['ചൂടാറും മുമ്പേ അടുത്തത്!', 'The next one, before it cools down!'],
  ['ഗാലറി ഇപ്പോഴും തിളയ്ക്കുന്നു!', 'The gallery is still boiling!'],
]);
group('nominate.intro.frenzy', 'nominate.intro', FRENZY, 'peak', [
  ['ഈ തീ അണയുന്നില്ല! അടുത്തത്!', 'This fire will not go out! Next!'],
  ['ആവേശക്കൊടുമുടിയിൽ നിന്ന് അടുത്ത താരം!', 'From the peak of the excitement, the next player!'],
]);

group('nominate.origin', 'nominate.origin', CALM, 'calm', [
  ['{org} എന്ന തട്ടകത്തിൽ നിന്ന്...', 'From the home ground called {org}...'],
  ['{org} എന്ന കളരിയിൽ നിന്ന്...', 'From the school (kalari) called {org}...'],
  ['{org}... അവിടെ നിന്നാണ് വരവ്...', '{org}... that is where this one comes from...'],
], { perEntity: 'player' });

group('nominate.name', 'nominate.name', ['calm', 'building'], 'calm', [
  ['{player}, ലേലത്തട്ടിലേക്ക്!', '{player}, onto the auction floor!'],
  ['ഇതാ വരുന്നു... {player}!', 'Here comes... {player}!'],
], { perEntity: 'player' });

const POSITION_INTROS: Record<string, Row[]> = {
  GK: [
    ['ഗോൾകീപ്പർ... വലയ്ക്ക് മുന്നിലെ കോട്ട!', 'A goalkeeper... the fortress in front of the net!'],
    ['വല കാക്കാൻ ഒരു ഗോൾകീപ്പർ!', 'A goalkeeper to guard the net!'],
    ['ഗോൾമുഖത്തെ കാവൽ!', 'The guard of the goalmouth!'],
  ],
  DEF: [
    ['പ്രതിരോധനിരയിലെ കരുത്ത്!', 'Strength for the back line!'],
    ['ഒരു ഡിഫൻഡർ... പിൻനിരയുടെ കാവൽ!', 'A defender... the guard of the back line!'],
    ['പ്രതിരോധത്തിന്റെ മതിൽ!', 'A wall of defence!'],
  ],
  MID: [
    ['മധ്യനിരയുടെ എഞ്ചിൻ!', 'The engine of the midfield!'],
    ['കളി മെനയാൻ ഒരു മിഡ്ഫീൽഡർ!', 'A midfielder to weave the play!'],
    ['മധ്യനിരയിൽ നിന്ന് ഒരു താരം!', 'A player from the midfield!'],
  ],
  FWD: [
    ['ഗോളടിക്കാൻ ഒരു ഫോർവേഡ്!', 'A forward to score the goals!'],
    ['മുന്നേറ്റനിരയുടെ മൂർച്ച!', 'The cutting edge of the attack!'],
    ['എതിർവലയെ വിറപ്പിക്കാൻ ഒരാൾ!', 'Someone to make the opposing net tremble!'],
  ],
  ALL_ROUNDER: [
    ['ഏത് പൊസിഷനിലും ഇറങ്ങാം... ഓൾറൗണ്ടർ!', 'Can play in any position... an all-rounder!'],
    ['കളത്തിൽ എവിടെയും... ഒരു ഓൾറൗണ്ടർ!', 'Anywhere on the pitch... an all-rounder!'],
    ['എല്ലാ റോളിനും ഒരാൾ!', 'One player for every role!'],
  ],
};
const POSITION_SHORT: Record<string, Row[]> = {
  GK: [['ഗോൾകീപ്പർ!', 'Goalkeeper!'], ['വലയുടെ കാവൽ!', 'Guard of the net!']],
  DEF: [['ഡിഫൻഡർ!', 'Defender!'], ['പ്രതിരോധം!', 'Defence!']],
  MID: [['മിഡ്ഫീൽഡർ!', 'Midfielder!'], ['മധ്യനിര!', 'Midfield!']],
  FWD: [['ഫോർവേഡ്!', 'Forward!'], ['മുന്നേറ്റം!', 'Attack!']],
  ALL_ROUNDER: [['ഓൾറൗണ്ടർ!', 'All-rounder!'], ['എവിടെയും കളിക്കും!', 'Plays anywhere!']],
};
for (const pos of Object.keys(POSITION_INTROS)) {
  const key = pos.toLowerCase().replace('_', '');
  group(`nominate.position.${key}.calm`, 'nominate.position', CALM, 'calm', POSITION_INTROS[pos], { tags: { position: pos } });
  group(`nominate.position.${key}.short`, 'nominate.position', ['building', 'heated', 'frenzy'], 'rising', POSITION_SHORT[pos], { tags: { position: pos } });
}

group('nominate.base.calm', 'nominate.base', CALM, 'calm', [
  ['അടിസ്ഥാന വില...', 'Base price...'],
  ['ലേലം തുടങ്ങുന്നത്...', 'The bidding starts at...'],
  ['തുടക്കവില...', 'Opening price...'],
  ['വിളി തുടങ്ങുന്നത്...', 'The calls start at...'],
]);
group('nominate.base.short', 'nominate.base', ['building', 'heated', 'frenzy'], 'rising', [
  ['തുടക്കം...', 'Starting at...'],
  ['വില...', 'Price...'],
]);

/* ================================================================== bid calls (tails after price + team) */

group('bid.first.calm', 'bid.first', CALM, 'calm', [
  ['ലേലത്തിന് തുടക്കമായി.', 'The bidding is under way.'],
  ['ആദ്യ വിളി അവരുടേത്.', 'The first call is theirs.'],
  ['അവർ തുടങ്ങിവെച്ചു.', 'They have started it.'],
  ['പന്ത് ഉരുണ്ടു തുടങ്ങി.', 'The ball has started rolling.'],
  ['ആരാണ് അടുത്തത്?', 'Who is next?'],
]);
group('bid.first.building', 'bid.first', BUILDING, 'rising', [
  ['തുടക്കം ഗംഭീരം!', 'A grand start!'],
  ['കിക്കോഫ്!', 'Kick-off!'],
  ['കളി തുടങ്ങി!', 'The game is on!'],
]);
group('bid.first.heated', 'bid.first', HOT, 'rising', [
  ['നേരെ കളത്തിലേക്ക്!', 'Straight onto the pitch!'],
  ['തുടക്കം തന്നെ തീ!', 'Fire from the very start!'],
  ['ഇതാ തുടങ്ങി!', 'Here we go!'],
]);

group('bid.raise.calm', 'bid.raise', CALM, 'calm', [
  ['ലീഡ് ഇപ്പോൾ അവർക്ക്.', 'The lead is theirs now.'],
  ['അവർ മുന്നിൽ കയറി.', 'They have gone in front.'],
  ['പന്ത് ഇപ്പോൾ അവരുടെ കാലിൽ.', 'The ball is at their feet now.'],
  ['അവർ ഒരു പടി മുന്നിൽ.', 'They are one step ahead.'],
  ['മറുപടിയുണ്ടോ?', 'Is there an answer?'],
  ['അടുത്ത നീക്കം ആരുടേത്?', 'Whose move next?'],
]);
group('bid.raise.building', 'bid.raise', BUILDING, 'rising', [
  ['മുന്നിൽ!', 'In front!'],
  ['ലീഡ്!', 'The lead!'],
  ['മറുപടി!', 'An answer!'],
  ['ഇതാ വരുന്നു!', 'Here they come!'],
  ['കളി മുറുകുന്നു!', 'The game tightens!'],
]);
group('bid.raise.heated', 'bid.raise', HEATED, 'rising', [
  ['തിരിച്ചടി!', 'Hit back!'],
  ['വിട്ടുകൊടുക്കില്ല!', 'Will not give in!'],
  ['ഉടൻ മറുപടി!', 'Instant reply!'],
  ['നേരെ തിരിച്ച്!', 'Straight back!'],
]);

group('bid.war.calm', 'bid.war', CALM, 'calm', [
  ['ലേലം കൊഴുക്കുന്നു.', 'The bidding is warming up nicely.'],
  ['ആരും വിട്ടുകൊടുക്കുന്നില്ല.', 'Nobody is giving in.'],
  ['പോരാട്ടം തുടരുന്നു.', 'The fight goes on.'],
  ['ഇത് നീളുന്ന പോരാട്ടം.', 'This one is going the distance.'],
  ['ലേലത്തട്ടിൽ ചൂട് കൂടുന്നു.', 'It is getting hot on the auction floor.'],
]);
group('bid.war.building', 'bid.war', BUILDING, 'rising', [
  ['വിടില്ല!', 'They will not let go!'],
  ['പോരാട്ടം മുറുകുന്നു!', 'The fight tightens!'],
  ['വീറും വാശിയും!', 'Grit and fire!'],
  ['കൊമ്പുകോർക്കുന്നു!', 'Locking horns!'],
  ['ഇത് യുദ്ധം!', 'This is war!'],
]);
group('bid.war.heated', 'bid.war', HEATED, 'rising', [
  ['വാശി!', 'Pure grit!'],
  ['യുദ്ധം!', 'War!'],
  ['നിർത്താതെ!', 'Non-stop!'],
  ['തീപാറുന്നു!', 'Sparks are flying!'],
]);
group('bid.war.frenzy', 'bid.war', FRENZY, 'peak', [
  ['അവിശ്വസനീയം!', 'Unbelievable!'],
  ['തീ!', 'Fire!'],
  ['ഭ്രാന്തമായ ലേലം!', 'Crazy bidding!'],
  ['നിർത്തുന്നില്ല!', 'It will not stop!'],
]);

group('bid.jump.calm', 'bid.jump', CALM, 'calm', [
  ['വലിയൊരു ചാട്ടം!', 'A big leap!'],
  ['ഇത് ഗൗരവമുള്ള നീക്കം.', 'This is a serious move.'],
  ['അവർക്ക് ഈ താരത്തെ വേണം.', 'They want this player.'],
  ['ഒറ്റയടിക്ക് മുകളിലേക്ക്!', 'Up in one go!'],
]);
group('bid.jump.building', 'bid.jump', BUILDING, 'rising', [
  ['വലിയ ചാട്ടം!', 'Big jump!'],
  ['ഒറ്റയടിക്ക്!', 'In one go!'],
  ['ഗൗരവമായ നീക്കം!', 'A serious move!'],
  ['കുതിപ്പ്!', 'A surge!'],
]);
group('bid.jump.heated', 'bid.jump', HEATED, 'rising', [
  ['കുതിച്ചുചാട്ടം!', 'A leap!'],
  ['ഒറ്റയടി!', 'One blow!'],
  ['ഉഗ്രൻ നീക്കം!', 'A terrific move!'],
]);
group('bid.jump.frenzy', 'bid.jump', FRENZY, 'peak', [
  ['കുതിച്ചുചാട്ടം!', 'A leap!'],
  ['ഉഗ്രൻ!', 'Terrific!'],
]);

/* ================================================================== countdown */

group('countdown.once.calm', 'countdown.once', ['calm', 'building'], 'calm', [
  ['ഒന്നാം വിളി...', 'First call...'],
  ['ഒരു തവണ...', 'Going once...'],
  ['ആരുമില്ലേ? ഒന്നാം വിളി...', 'Nobody? First call...'],
  ['ഒന്നാം വിളി... ഇനിയും സമയമുണ്ട്.', 'First call... there is still time.'],
]);
group('countdown.once.hot', 'countdown.once', HOT, 'rising', [
  ['ഒന്നാം വിളി!', 'First call!'],
  ['ഒരു തവണ!', 'Going once!'],
  ['ഒന്നാം വിളി... ശ്രദ്ധിക്കുക!', 'First call... pay attention!'],
]);
group('countdown.once.hush', 'countdown.once', HUSH, 'calm', [
  ['ഒന്നാം വിളി...', 'First call...'],
  ['ഒരു തവണ...', 'Going once...'],
  ['നിശബ്ദതയിൽ... ഒന്നാം വിളി...', 'In the silence... first call...'],
  ['സമയം തീരുന്നു... ഒന്നാം വിളി...', 'Time is running out... first call...'],
]);
group('countdown.twice.calm', 'countdown.twice', ['calm', 'building'], 'calm', [
  ['രണ്ടാം വിളി...', 'Second call...'],
  ['രണ്ടു തവണ...', 'Going twice...'],
  ['രണ്ടാം വിളി... അവസാന അവസരം!', 'Second call... last chance!'],
  ['രണ്ടാം വിളി... ആരുമില്ലേ?', 'Second call... nobody?'],
]);
group('countdown.twice.hot', 'countdown.twice', HOT, 'rising', [
  ['രണ്ടാം വിളി!', 'Second call!'],
  ['അവസാന അവസരം!', 'Last chance!'],
  ['രണ്ടാം വിളി... മുന്നറിയിപ്പ്!', 'Second call... fair warning!'],
]);
group('countdown.twice.hush', 'countdown.twice', HUSH, 'calm', [
  ['രണ്ടാം വിളി...', 'Second call...'],
  ['അവസാന അവസരം...', 'Last chance...'],
  ['മുന്നറിയിപ്പ്... രണ്ടാം വിളി...', 'Fair warning... second call...'],
  ['ഇനി ചുറ്റിക മാത്രം... രണ്ടാം വിളി...', 'Only the hammer left now... second call...'],
]);
group('countdown.last', 'countdown.last', ANY, 'calm', [
  ['ഈ വിലയ്ക്ക് ആരുമില്ലേ?', 'Nobody at this price?'],
  ['അവസാന വിളി... ആരെങ്കിലും?', 'Last call... anyone?'],
  ['ഒരു കൈ ഉയരുമോ?', 'Will a hand go up?'],
  ['ആരുണ്ട്?', 'Who is there?'],
]);

/* ================================================================== sold */

group('sold.hammer.calm', 'sold.hammer', ['calm', 'building'], 'rising', [
  ['വിറ്റുപോയി!', 'Sold!'],
  ['ഉറപ്പിച്ചു!', 'Done deal!'],
  ['ചുറ്റിക വീണു!', 'The hammer falls!'],
  ['സോൾഡ്!', 'Sold! (the English word, as Kerala auctions say it)'],
]);
group('sold.hammer.hot', 'sold.hammer', HOT, 'peak', [
  ['വിറ്റുപോയി!', 'Sold! (peak)'],
  ['ചുറ്റിക വീണു!', 'The hammer falls! (peak)'],
  ['ഉറപ്പിച്ചു!', 'Done deal! (peak)'],
  ['സോൾഡ്!', 'Sold! (peak)'],
]);
group('sold.team', 'sold.team', ['calm', 'building'], 'calm', [
  ['ടീം {team} സ്വന്തമാക്കി!', 'Team {team} take the player!'],
  ['ടീം {team} ഈ താരത്തെ കൂടെക്കൂട്ടി!', 'Team {team} bring this player into the fold!'],
  ['ഇനി ടീം {team} ജേഴ്സിയിൽ!', 'Now in the Team {team} jersey!'],
], { perEntity: 'team' });
group('sold.reaction.calm', 'sold.reaction', CALM, 'calm', [
  ['നല്ലൊരു സൈനിംഗ്.', 'A good signing.'],
  ['മികച്ച തിരഞ്ഞെടുപ്പ്.', 'An excellent choice.'],
  ['ശാന്തമായ ഒരു ഇടപാട്.', 'A quiet bit of business.'],
  ['പുതിയ തട്ടകത്തിലേക്ക് സ്വാഗതം!', 'Welcome to a new home!'],
  ['അവർക്ക് സന്തോഷിക്കാം.', 'They can be pleased with that.'],
]);
group('sold.reaction.building', 'sold.reaction', BUILDING, 'rising', [
  ['ഡൺ ഡീൽ!', 'Done deal! (English, as Kerala auctions say it)'],
  ['ബുദ്ധിപരമായ നീക്കം!', 'A smart move!'],
  ['അർഹിച്ച ജയം!', 'A deserved win!'],
  ['നല്ല കച്ചവടം!', 'Good business!'],
]);
group('sold.reaction.heated', 'sold.reaction', HEATED, 'rising', [
  ['എന്തൊരു പോരാട്ടം!', 'What a battle!'],
  ['കഠിനമായ പോരാട്ടത്തിനൊടുവിൽ!', 'At the end of a hard fight!'],
  ['വാശിയേറിയ ലേലം!', 'A fiercely fought auction!'],
  ['അവസാനം വരെ പൊരുതി!', 'They fought to the very end!'],
  ['എന്തൊരു മത്സരം!', 'What a contest!'],
]);
group('sold.reaction.frenzy', 'sold.reaction', FRENZY, 'peak', [
  ['എന്തൊരു പോരാട്ടം!', 'What a battle! (peak)'],
  ['അവിശ്വസനീയം!', 'Unbelievable!'],
  ['ഗാലറി ഇളകി മറിയുന്നു!', 'The gallery is in uproar!'],
  ['എന്തൊരു ക്ലൈമാക്സ്!', 'What a climax!'],
  ['ഇതാണ് ലേലം! ഇതാണ് ആവേശം!', 'This is an auction! This is excitement!'],
]);

/* ================================================================== unsold */

group('unsold.lead', 'unsold.lead', ANY, 'calm', [
  ['ആവശ്യക്കാരില്ല...', 'No takers...'],
  ['ഇത്തവണ ആരും കൈ ഉയർത്തിയില്ല...', 'Not a hand went up this time...'],
  ['നിർഭാഗ്യം...', 'Bad luck...'],
  ['ആരും വിളിച്ചില്ല...', 'Nobody called...'],
  ['ഇപ്പോൾ വിൽക്കപ്പെട്ടില്ല...', 'Not sold, for now...'],
]);
group('unsold.comfort', 'unsold.comfort', ANY, 'calm', [
  ['ഒരവസരം കൂടി വരും...', 'Another chance will come...'],
  ['കഥ ഇവിടെ തീരുന്നില്ല...', 'The story does not end here...'],
  ['കളി ഇനിയും ബാക്കിയുണ്ട്...', 'There is still a game to play...'],
]);

/* ================================================================== callouts (intensity tracker cues) */

group('callout.record.tail.calm', 'callout.record', CALM, 'calm', [
  ['ഇത് ഇന്നത്തെ റെക്കോർഡ് വിലയാണ്.', 'That is the record price today.'],
  ['റെക്കോർഡ് ഭേദിക്കപ്പെട്ടിരിക്കുന്നു.', 'The record has been broken.'],
], { tags: { form: 'tail' } });
group('callout.record.tail.building', 'callout.record', BUILDING, 'rising', [
  ['പുതിയ റെക്കോർഡ്!', 'A new record!'],
  ['റെക്കോർഡ് വില!', 'A record price!'],
  ['ഇന്നത്തെ ഏറ്റവും ഉയർന്ന വില!', 'The highest price today!'],
], { tags: { form: 'tail' } });
group('callout.record.tail.heated', 'callout.record', HEATED, 'rising', [
  ['റെക്കോർഡ്!', 'Record!'],
  ['പുതിയ റെക്കോർഡ്!', 'A new record!'],
  ['റെക്കോർഡ് തകർന്നു!', 'The record is smashed!'],
], { tags: { form: 'tail' } });
group('callout.record.tail.frenzy', 'callout.record', FRENZY, 'peak', [
  ['റെക്കോർഡ്!', 'Record! (peak)'],
  ['റെക്കോർഡ് തകർന്നു!', 'The record is smashed! (peak)'],
], { tags: { form: 'tail' } });
group('callout.record.suffix', 'callout.record', ANY, 'rising', [
  ['ഇന്നത്തെ റെക്കോർഡ് വില!', 'The record price of the day!'],
  ['പുതിയ റെക്കോർഡ്!', 'A new record!'],
  ['റെക്കോർഡ് പുസ്തകത്തിലേക്ക്!', 'Into the record books!'],
  ['ചരിത്രവില!', 'A historic price!'],
], { tags: { form: 'suffix' } });

group('callout.late.calm', 'callout.lateBid', CALM, 'calm', [
  ['അവസാന നിമിഷം ഒരു വിളി!', 'A call at the last moment!'],
  ['വൈകിയെത്തിയ വിളി!', 'A late call!'],
  ['സമയം തീരും മുമ്പേ!', 'Before the clock runs out!'],
], { tags: { late: 'late' } });
group('callout.late.building', 'callout.lateBid', BUILDING, 'rising', [
  ['അവസാന നിമിഷം!', 'The last moment!'],
  ['വൈകിയ വിളി!', 'A late call!'],
  ['ഇതാ ഒരു ലേറ്റ് ബിഡ്!', 'Here is a late bid!'],
], { tags: { late: 'late' } });
group('callout.late.hot', 'callout.lateBid', HOT, 'rising', [
  ['അവസാന നിമിഷം!', 'The last moment!'],
  ['ലേറ്റ് ബിഡ്!', 'Late bid!'],
  ['ഇപ്പോഴോ!', 'Now of all times!'],
], { tags: { late: 'late' } });
group('callout.latelate.calm', 'callout.lateBid', CALM, 'calm', [
  ['അവസാന സെക്കൻഡിൽ!', 'In the very last second!'],
  ['ശ്വാസം നിലയ്ക്കുന്ന നിമിഷം!', 'A moment that stops your breath!'],
  ['ചുറ്റിക വീഴും മുമ്പേ!', 'Just before the hammer falls!'],
], { tags: { late: 'lateLate' } });
group('callout.latelate.building', 'callout.lateBid', BUILDING, 'rising', [
  ['അവസാന സെക്കൻഡ്!', 'The last second!'],
  ['തലനാരിഴയ്ക്ക്!', 'By a hair\'s breadth!'],
  ['ഇഞ്ചുറി ടൈമിൽ!', 'In injury time!'],
], { tags: { late: 'lateLate' } });
group('callout.latelate.hot', 'callout.lateBid', HOT, 'rising', [
  ['ഇഞ്ചുറി ടൈം!', 'Injury time!'],
  ['തലനാരിഴ!', 'A hair\'s breadth!'],
  ['അവസാന സെക്കൻഡ്!', 'The last second!'],
], { tags: { late: 'lateLate' } });

group('callout.allin.calm', 'callout.allIn', CALM, 'calm', [
  ['അവർ എല്ലാം പണയം വെക്കുന്നു!', 'They are staking everything!'],
  ['പേഴ്സ് മുഴുവൻ കളത്തിൽ!', 'The whole purse is on the pitch!'],
  ['അവർ സർവവും എറിയുന്നു!', 'They are throwing everything in!'],
]);
group('callout.allin.building', 'callout.allIn', BUILDING, 'rising', [
  ['എല്ലാം പണയം!', 'Everything at stake!'],
  ['ഓൾ ഇൻ!', 'All in!'],
  ['സർവവും!', 'Everything!'],
]);
group('callout.allin.heated', 'callout.allIn', HEATED, 'rising', [
  ['ഓൾ ഇൻ!', 'All in!'],
  ['എല്ലാം കളത്തിൽ!', 'Everything on the pitch!'],
  ['പിന്മാറ്റമില്ല!', 'No way back!'],
]);
group('callout.allin.frenzy', 'callout.allIn', FRENZY, 'peak', [
  ['ഓൾ ഇൻ!', 'All in! (peak)'],
  ['എല്ലാം കളത്തിൽ!', 'Everything on the pitch! (peak)'],
]);

group('callout.statement.calm', 'callout.statement', CALM, 'calm', [
  ['ഇതൊരു പ്രഖ്യാപനമാണ്!', 'This is a declaration!'],
  ['ശക്തമായ സന്ദേശം!', 'A strong message!'],
  ['അവർ നയം വ്യക്തമാക്കി!', 'They have made their intentions clear!'],
]);
group('callout.statement.building', 'callout.statement', BUILDING, 'rising', [
  ['ഒരു പ്രഖ്യാപനം!', 'A declaration!'],
  ['സന്ദേശം വ്യക്തം!', 'Message received!'],
  ['ശക്തമായ നീക്കം!', 'A strong move!'],
]);
group('callout.statement.hot', 'callout.statement', HOT, 'rising', [
  ['പ്രഖ്യാപനം!', 'A declaration!'],
  ['സന്ദേശം!', 'Message sent!'],
  ['ഉഗ്രൻ!', 'Terrific!'],
]);

group('callout.entrant.third', 'callout.newEntrant', ['calm', 'building'], 'rising', [
  ['മൂന്നാമതൊരു ടീം കൂടി!', 'A third team joins in!'],
  ['ഇതാ മൂന്നാമത്തെ ടീം!', 'Here is the third team!'],
], { tags: { ordinal: 3 } });
group('callout.entrant.fourth', 'callout.newEntrant', ['calm', 'building'], 'rising', [
  ['നാലാമതൊരു ടീം കൂടി!', 'A fourth team joins in!'],
  ['ഇതാ നാലാമത്തെ ടീം!', 'Here is the fourth team!'],
], { tags: { ordinal: 4 } });
group('callout.entrant.more', 'callout.newEntrant', ['calm', 'building'], 'rising', [
  ['ഇനിയുമൊരു ടീം!', 'Yet another team!'],
  ['പുതിയൊരു ടീം കൂടി!', 'One more new team!'],
  ['പുതിയ അവകാശി!', 'A new claimant!'],
], { tags: { ordinal: 'more' } });
group('callout.entrant.third.hot', 'callout.newEntrant', HOT, 'rising', [
  ['മൂന്നാം ടീം!', 'Third team!'],
  ['ഒരാൾ കൂടി!', 'One more!'],
], { tags: { ordinal: 3 } });
group('callout.entrant.fourth.hot', 'callout.newEntrant', HOT, 'rising', [
  ['നാലാം ടീം!', 'Fourth team!'],
  ['ഒരാൾ കൂടി!', 'One more!'],
], { tags: { ordinal: 4 } });
group('callout.entrant.more.hot', 'callout.newEntrant', HOT, 'rising', [
  ['പുതിയ ടീം!', 'A new team!'],
  ['ഒരാൾ കൂടി!', 'One more!'],
], { tags: { ordinal: 'more' } });

group('callout.duel.calm', 'callout.duel', CALM, 'calm', [
  ['ഇത് നേർക്കുനേർ പോരാട്ടം!', 'This is a head-to-head fight!'],
  ['രണ്ട് ടീമുകൾ മാത്രം!', 'Just two teams!'],
  ['ഒരു ദ്വന്ദ്വയുദ്ധം!', 'A duel!'],
], { tags: { beat: 4 } });
group('callout.duel.building', 'callout.duel', BUILDING, 'rising', [
  ['നേർക്കുനേർ!', 'Head to head!'],
  ['രണ്ടുപേർ മാത്രം!', 'Only two!'],
  ['ദ്വന്ദ്വയുദ്ധം!', 'A duel!'],
], { tags: { beat: 4 } });
group('callout.duel.hot', 'callout.duel', HOT, 'rising', [
  ['നേർക്കുനേർ!', 'Head to head!'],
  ['ദ്വന്ദ്വയുദ്ധം!', 'A duel!'],
  ['രണ്ടുപേർ!', 'Just two!'],
], { tags: { beat: 4 } });
group('callout.duel8.calm', 'callout.duel', CALM, 'calm', [
  ['ആരും വിട്ടുകൊടുക്കുന്നില്ല!', 'Nobody gives an inch!'],
  ['ഒരടി പിന്നോട്ടില്ല!', 'Not one step back!'],
  ['കണ്ണിമ ചിമ്മാതെ ഇരുവരും!', 'Neither side blinks!'],
], { tags: { beat: 8 } });
group('callout.duel8.building', 'callout.duel', BUILDING, 'rising', [
  ['ആരും പിന്മാറുന്നില്ല!', 'No one backs down!'],
  ['ഒരടി പിന്നോട്ടില്ല!', 'Not one step back!'],
  ['ഇരുവരും വിടുന്നില്ല!', 'Neither will let go!'],
], { tags: { beat: 8 } });
group('callout.duel8.hot', 'callout.duel', HOT, 'rising', [
  ['പിന്മാറ്റമില്ല!', 'No retreat!'],
  ['ഒരടി പിന്നോട്ടില്ല!', 'Not one step back!'],
  ['വിട്ടുകൊടുക്കില്ല!', 'Will not give in!'],
], { tags: { beat: 8 } });

group('callout.reentry.calm', 'callout.reentry', CALM, 'calm', [
  ['അവർ തിരിച്ചെത്തി!', 'They are back!'],
  ['വീണ്ടും കളത്തിലേക്ക്!', 'Back onto the pitch!'],
  ['ഒരു തിരിച്ചുവരവ്!', 'A comeback!'],
]);
group('callout.reentry.building', 'callout.reentry', BUILDING, 'rising', [
  ['തിരിച്ചെത്തി!', 'They are back!'],
  ['തിരിച്ചുവരവ്!', 'A comeback!'],
  ['വീണ്ടും!', 'Again!'],
]);
group('callout.reentry.hot', 'callout.reentry', HOT, 'rising', [
  ['തിരിച്ചുവരവ്!', 'A comeback!'],
  ['വീണ്ടും അവർ!', 'Them again!'],
]);

group('callout.milestone.double', 'callout.milestone', ANY, 'rising', [
  ['തുടക്കവിലയുടെ ഇരട്ടി!', 'Double the opening price!'],
  ['വില ഇരട്ടിയായി!', 'The price has doubled!'],
  ['ഇരട്ടിയും കടന്നു!', 'Past double already!'],
], { tags: { multiple: 2 } });
group('callout.milestone.triple', 'callout.milestone', ANY, 'rising', [
  ['തുടക്കവിലയുടെ മൂന്നിരട്ടി!', 'Three times the opening price!'],
  ['വില മൂന്നിരട്ടി!', 'The price has tripled!'],
  ['മൂന്നിരട്ടിയും കടന്നു!', 'Past three times already!'],
], { tags: { multiple: 3 } });

group('callout.lull', 'callout.lull', HUSH, 'calm', [
  ['നിശബ്ദത...', 'Silence...'],
  ['ശ്വാസമടക്കിപ്പിടിച്ച്...', 'Everyone holding their breath...'],
  ['ഹാൾ നിശ്ചലം...', 'The hall is still...'],
  ['ഒരു സൂചി വീണാൽ കേൾക്കാം...', 'You could hear a pin drop...'],
  ['എല്ലാ കണ്ണുകളും ചുറ്റികയിലേക്ക്...', 'All eyes on the hammer...'],
  ['കാത്തിരിപ്പ്...', 'The wait...'],
]);
group('callout.unsoldrisk', 'callout.unsoldRisk', ANY, 'calm', [
  ['ഇതുവരെ ഒരു വിളിയുമില്ല...', 'Not a single call yet...'],
  ['ഇപ്പോഴും നിശബ്ദം...', 'Still silent...'],
  ['ആരും കൈ ഉയർത്തിയിട്ടില്ല...', 'No hand has gone up...'],
]);
group('callout.anyone', 'callout.anyone', ANY, 'calm', [
  ['ആരുണ്ട്?', 'Who is there?'],
  ['ആരെങ്കിലും?', 'Anyone?'],
  ['ആരാണ് തുടങ്ങുന്നത്?', 'Who will start us off?'],
]);
group('callout.firstsale', 'callout.firstSale', ANY, 'rising', [
  ['ഇന്നത്തെ ആദ്യ സൈനിംഗ്!', 'The first signing of the day!'],
  ['ആദ്യ സൈനിംഗ് പിറന്നു!', 'The first signing is born!'],
  ['ലേലത്തിലെ ആദ്യ താരം!', 'The first player of the auction!'],
  ['അക്കൗണ്ട് തുറന്നു!', 'The account is open!'],
]);
group('callout.purselow.slot', 'callout.purseLow', ANY, 'calm', [
  ['അവർക്ക് ഇനി ഒരു സ്ഥാനം മാത്രം.', 'Only one place left for them now.'],
  ['ഇനി ഒരേയൊരു ഒഴിവ്.', 'Just one vacancy left.'],
  ['ടീം നിറയാൻ ഒരാൾ കൂടി.', 'One more and the squad is full.'],
], { tags: { purse: 'lastSlot' } });
group('callout.purselow.purse', 'callout.purseLow', ANY, 'calm', [
  ['പേഴ്സ് ഏതാണ്ട് കാലി.', 'The purse is nearly empty.'],
  ['ഖജനാവ് ശോഷിക്കുന്നു.', 'The treasury is running dry.'],
  ['ഇനി കരുതലോടെ വേണം.', 'They must tread carefully now.'],
  ['പണം തീരാറായി.', 'The money is nearly gone.'],
], { tags: { purse: 'purse' } });

/* ================================================================== storylines (StoryEngine talking points) */

const NEED: Record<string, Row[]> = {
  GK: [
    ['അവർക്ക് ഇപ്പോഴും ഒരു ഗോൾകീപ്പർ ഇല്ല!', 'They still have no goalkeeper!'],
    ['വല കാക്കാൻ ഇനിയും ആളില്ല!', 'Still nobody to guard their net!'],
    ['ഗോൾകീപ്പർ ഇല്ലാതെയാണ് അവർ!', 'They are without a goalkeeper!'],
  ],
  DEF: [
    ['അവരുടെ പ്രതിരോധത്തിൽ ഇനിയും ആളില്ല!', 'Still nobody in their defence!'],
    ['അവർക്ക് ഒരു ഡിഫൻഡർ വേണം!', 'They need a defender!'],
    ['പിൻനിര ഇപ്പോഴും ശൂന്യം!', 'The back line is still empty!'],
  ],
  MID: [
    ['അവർക്ക് ഇപ്പോഴും ഒരു മിഡ്ഫീൽഡർ ഇല്ല!', 'They still have no midfielder!'],
    ['മധ്യനിര ഇപ്പോഴും ശൂന്യം!', 'The midfield is still empty!'],
    ['കളി മെനയാൻ അവർക്ക് ആളില്ല!', 'They have nobody to build the play!'],
  ],
  FWD: [
    ['അവർക്ക് ഇപ്പോഴും ഒരു ഫോർവേഡ് ഇല്ല!', 'They still have no forward!'],
    ['ഗോളടിക്കാൻ ഇനിയും ആളില്ല!', 'Still nobody to score the goals!'],
    ['മുന്നേറ്റനിര ഇപ്പോഴും ശൂന്യം!', 'The front line is still empty!'],
  ],
};
for (const pos of Object.keys(NEED)) group(`story.need.${pos.toLowerCase()}`, 'story.need', ANY, 'calm', NEED[pos], { tags: { position: pos } });
group('story.needhook', 'story.needHook', ANY, 'calm', [
  ['ഇതാ അവസരം!', 'Here is the chance!'],
  ['ഇത് അവരുടെ അവസരം!', 'This is their chance!'],
  ['ഇതാ, അവർക്കുള്ള താരം?', 'Here, perhaps, is the player for them?'],
]);
group('story.needbidder', 'story.needBidder', ANY, 'calm', [
  ['അവർക്ക് ഈ താരത്തെ അത്യാവശ്യമാണ്!', 'They badly need this player!'],
  ['കാരണം വ്യക്തം... ഈ പൊസിഷനിൽ അവർക്ക് ആളില്ല!', 'The reason is clear... they have nobody in this position!'],
  ['ഈ ഒഴിവ് നികത്താനാണ് അവരുടെ ശ്രമം!', 'They are trying to fill exactly this gap!'],
]);
group('story.needmany', 'story.needMany', ANY, 'calm', [
  ['പല ടീമുകൾക്കും ഈ പൊസിഷനിൽ ആളില്ല!', 'Several teams have nobody in this position!'],
  ['ആവശ്യക്കാർ ഏറെ!', 'Plenty of teams need one!'],
  ['ഈ താരത്തിനായി പലരും കാത്തിരിക്കുന്നു!', 'Many have been waiting for a player like this!'],
]);

group('story.purse.top', 'story.purse', ANY, 'calm', [
  ['പേഴ്സിൽ ഇപ്പോൾ ഏറ്റവും കൂടുതൽ പണം അവർക്കാണ്!', 'They now have the most money in the purse!'],
  ['ഖജനാവ് ഏറ്റവും നിറഞ്ഞത് അവരുടേതാണ്!', 'Theirs is the fullest treasury now!'],
  ['ഇനി ഏറ്റവും കരുത്തുള്ള പേഴ്സ് അവരുടേത്!', 'The strongest purse is theirs now!'],
], { tags: { variant: 'top' } });
group('story.purse.spent', 'story.purse', ANY, 'calm', [
  ['പേഴ്സിന്റെ ഭൂരിഭാഗവും ചെലവാക്കിക്കഴിഞ്ഞു!', 'Most of the purse is already spent!'],
  ['അവർ ധാരാളം ചെലവിട്ടു... ഇനി സൂക്ഷിക്കണം!', 'They have spent a lot... careful from here!'],
  ['ഖജനാവ് മെലിഞ്ഞു തുടങ്ങി!', 'The treasury is getting thin!'],
], { tags: { variant: 'spent' } });
group('story.purse.squeeze', 'story.purse', ANY, 'calm', [
  ['ഇനി അടിസ്ഥാന വിലയ്ക്ക് മാത്രമേ അവർക്ക് വാങ്ങാനാകൂ!', 'From now on they can only buy at the base price!'],
  ['ബാക്കി സ്ഥാനങ്ങൾ നിറയ്ക്കാൻ പണം കഷ്ടി!', 'Barely enough money left to fill the remaining places!'],
  ['ഇനി ഓരോ നാണയവും വിലപ്പെട്ടത്!', 'Every coin counts now!'],
], { tags: { variant: 'squeeze' } });
group('story.purse.rich', 'story.purse', ANY, 'calm', [
  ['പേഴ്സിൽ ഇനിയും ധാരാളം ബാക്കി!', 'Still plenty left in the purse!'],
  ['അവർ പണം കരുതിവെച്ചിരിക്കുന്നു!', 'They have kept their money back!'],
  ['വലിയൊരു നീക്കത്തിന് അവർ കാത്തിരിക്കുന്നോ?', 'Are they waiting for a big move?'],
], { tags: { variant: 'rich' } });

group('story.rivalry', 'story.rivalry', ANY, 'calm', [
  ['വീണ്ടും നേർക്കുനേർ!', 'Head to head again!'],
  ['ഇന്നത്തെ വൈരികൾ!', 'The rivals of the day!'],
  ['പഴയ കണക്കുകൾ തീർക്കാൻ!', 'Old scores to settle!'],
  ['ഇവർ തമ്മിൽ വീണ്ടും!', 'These two, again!'],
  ['ഈ പോരാട്ടം നമ്മൾ മുമ്പും കണ്ടതാണ്!', 'We have seen this fight before!'],
]);

group('story.rivalry.tail', 'story.rivalry', ANY, 'rising', [
  ['വീണ്ടും നേർക്കുനേർ!', 'Head to head again!'],
  ['പഴയ വൈരികൾ!', 'Old rivals!'],
  ['വീണ്ടും ഇവർ തമ്മിൽ!', 'These two again!'],
], { tags: { form: 'tail' } });

group('story.streak.win', 'story.streak', ANY, 'rising', [
  ['തുടർച്ചയായ മൂന്നാം സൈനിംഗ്!', 'A third signing in a row!'],
  ['ഒന്നിനു പിറകെ ഒന്നായി!', 'One after another!'],
  ['ഹാട്രിക്!', 'A hat-trick!'],
  ['അവരെ തടയാൻ ആരുമില്ലേ?', 'Is there nobody to stop them?'],
], { tags: { variant: 'win' } });
group('story.streak.lose', 'story.streak', ANY, 'calm', [
  ['മൂന്നാം തവണയും കൈവിട്ടു!', 'It slips away for the third time!'],
  ['വീണ്ടും നിരാശ!', 'Disappointment again!'],
  ['ഭാഗ്യം അവർക്കൊപ്പമില്ല...', 'Luck is not on their side...'],
  ['വീണ്ടും രണ്ടാമത്...', 'Second best, once again...'],
], { tags: { variant: 'lose' } });

group('story.bargain', 'story.bargain', ANY, 'calm', [
  ['ചുളുവിലയ്ക്ക് ഒരു താരം!', 'A player for a song!'],
  ['എന്തൊരു ലാഭം!', 'What a bargain!'],
  ['തുച്ഛവിലയ്ക്ക്!', 'For next to nothing!'],
  ['ഇന്നത്തെ ഏറ്റവും നല്ല കച്ചവടമാകാം!', 'This could be the deal of the day!'],
  ['അവർ ചിരിക്കുന്നുണ്ടാകും!', 'They will be smiling!'],
]);
group('story.overpay', 'story.overpay', ANY, 'calm', [
  ['അവർക്ക് ഈ താരത്തെ അത്രയ്ക്ക് വേണമായിരുന്നു!', 'They wanted this player that badly!'],
  ['വില നോക്കിയില്ല... ഹൃദയം പറഞ്ഞു!', 'They did not look at the price... the heart decided!'],
  ['എന്ത് വില കൊടുത്തും!', 'At any price!'],
  ['വലിയ നിക്ഷേപം!', 'A big investment!'],
  ['ഈ താരത്തിൽ അവർക്ക് വലിയ വിശ്വാസം!', 'They have great faith in this player!'],
]);
group('story.reunion', 'story.reunion', ANY, 'calm', [
  ['പഴയ കൂട്ടുകാർ വീണ്ടും ഒരേ ടീമിൽ!', 'Old friends in the same team again!'],
  ['ഒരേ കളരിയിൽ നിന്ന്, വീണ്ടും ഒന്നിച്ച്!', 'From the same school, together again!'],
  ['കൂട്ടുകെട്ട് വീണ്ടും!', 'The partnership is back!'],
  ['പരിചിതമായ മുഖങ്ങൾക്കൊപ്പം!', 'Among familiar faces!'],
  ['ഇതൊരു പുനഃസമാഗമം!', 'This is a reunion!'],
]);

const FIRST_POS: Record<string, Row[]> = {
  GK: [['ഇന്നത്തെ ആദ്യ ഗോൾകീപ്പർ!', 'The first goalkeeper of the day!'], ['ആദ്യ ഗോൾകീപ്പർ വിറ്റുപോയി!', 'The first goalkeeper is sold!']],
  DEF: [['ഇന്നത്തെ ആദ്യ ഡിഫൻഡർ!', 'The first defender of the day!'], ['ആദ്യ ഡിഫൻഡർ വിറ്റുപോയി!', 'The first defender is sold!']],
  MID: [['ഇന്നത്തെ ആദ്യ മിഡ്ഫീൽഡർ!', 'The first midfielder of the day!'], ['ആദ്യ മിഡ്ഫീൽഡർ വിറ്റുപോയി!', 'The first midfielder is sold!']],
  FWD: [['ഇന്നത്തെ ആദ്യ ഫോർവേഡ്!', 'The first forward of the day!'], ['ആദ്യ ഫോർവേഡ് വിറ്റുപോയി!', 'The first forward is sold!']],
  ALL_ROUNDER: [['ഇന്നത്തെ ആദ്യ ഓൾറൗണ്ടർ!', 'The first all-rounder of the day!'], ['ആദ്യ ഓൾറൗണ്ടർ വിറ്റുപോയി!', 'The first all-rounder is sold!']],
};
for (const pos of Object.keys(FIRST_POS))
  group(`story.first.${pos.toLowerCase().replace('_', '')}`, 'story.first', ANY, 'rising', FIRST_POS[pos], { tags: { variant: 'position', position: pos } });
group('story.first.team', 'story.first', ANY, 'calm', [
  ['അവരുടെ ആദ്യ സൈനിംഗ്!', 'Their first signing!'],
  ['അവർ അക്കൗണ്ട് തുറന്നു!', 'They have opened their account!'],
  ['ഒടുവിൽ അവർക്കും ഒരു താരം!', 'At last, a player for them too!'],
], { tags: { variant: 'team' } });
group('story.first.t100', 'story.first', ANY, 'rising', [
  ['ഇന്നാദ്യമായി വില മൂന്നക്കത്തിൽ!', 'For the first time today, a three-figure price!'],
  ['മൂന്നക്ക വിലയിലെത്തിയ ആദ്യ താരം!', 'The first player to reach three figures!'],
], { tags: { variant: 'threshold', threshold: 100 } });
group('story.first.t200', 'story.first', ANY, 'rising', [
  ['ഇരുന്നൂറിലെത്തിയ ആദ്യ താരം!', 'The first player to reach two hundred!'],
  ['ഇന്നാദ്യമായി ഇരുന്നൂറിലേക്ക്!', 'Two hundred, for the first time today!'],
], { tags: { variant: 'threshold', threshold: 200 } });
group('story.first.t500', 'story.first', ANY, 'rising', [
  ['അഞ്ഞൂറിലെത്തിയ ആദ്യ താരം!', 'The first player to reach five hundred!'],
  ['ഇന്നാദ്യമായി അഞ്ഞൂറിലേക്ക്!', 'Five hundred, for the first time today!'],
], { tags: { variant: 'threshold', threshold: 500 } });
group('story.first.t1000', 'story.first', ANY, 'peak', [
  ['ഇന്നാദ്യമായി വില നാലക്കത്തിൽ!', 'For the first time today, a four-figure price!'],
  ['ആയിരത്തിലെത്തിയ ആദ്യ താരം!', 'The first player to reach a thousand!'],
], { tags: { variant: 'threshold', threshold: 1000 } });

group('story.progress.halfway', 'story.progress', ANY, 'calm', [
  ['ലേലം പകുതി പിന്നിട്ടു!', 'The auction is past the halfway mark!'],
  ['ആദ്യ പകുതി കഴിഞ്ഞു... ഇനി രണ്ടാം പകുതി!', 'The first half is over... now the second half!'],
  ['ഹാഫ് ടൈം!', 'Half time!'],
], { tags: { variant: 'halfway' } });
group('story.progress.lastfive', 'story.progress', ANY, 'calm', [
  ['ഇനി അഞ്ച് താരങ്ങൾ മാത്രം!', 'Only five players left!'],
  ['അവസാന അഞ്ചിലേക്ക്!', 'Into the last five!'],
  ['ഇനി അഞ്ചുപേർ... പല ടീമുകളും ഇപ്പോഴും അപൂർണ്ണം!', 'Five to go... and several squads are still incomplete!'],
], { tags: { variant: 'lastFive' } });
group('story.progress.last', 'story.progress', ANY, 'rising', [
  ['അവസാന താരം!', 'The last player!'],
  ['ഇതാ ലേലത്തിലെ അവസാന പേര്!', 'Here is the last name of the auction!'],
  ['ഫൈനൽ വിസിൽ അടുത്തു... അവസാന താരം!', 'The final whistle is close... the last player!'],
], { tags: { variant: 'last' } });

group('story.silent', 'story.silent', ANY, 'calm', [
  ['അവർ ഇപ്പോഴും കാത്തിരിക്കുകയാണ്...', 'They are still waiting...'],
  ['ഏറെ നേരമായി അവർ നിശബ്ദരാണ്...', 'They have been quiet for a long while...'],
  ['അവരുടെ ഊഴം എപ്പോൾ?', 'When will their moment come?'],
  ['അവർ എന്തിനോ കാത്തിരിക്കുന്നു...', 'They are waiting for something...'],
]);

/* ================================================================== between lots */

group('between.breath', 'between.breath', ANY, 'rising', [
  ['ഒന്ന് ശ്വാസമെടുക്കാം!', 'Let us all take a breath!'],
  ['എന്തൊരു ലേലമായിരുന്നു അത്!', 'What an auction that was!'],
  ['ഹൃദയമിടിപ്പ് ഇപ്പോഴും കുറഞ്ഞിട്ടില്ല!', 'The heart is still racing!'],
]);
group('between.recap', 'between.recap', ANY, 'calm', [
  ['ഇനി അടുത്ത നറുക്കിനായി കാത്തിരിക്കാം...', 'Now we wait for the next draw...'],
  ['ടീമുകൾ കണക്കുകൂട്ടുകയാണ്...', 'The teams are doing their sums...'],
  ['ഓരോ ടീമും അടുത്ത നീക്കം ആലോചിക്കുന്നു...', 'Every team is planning its next move...'],
  ['ലേലത്തട്ട് അടുത്ത താരത്തിനായി ഒരുങ്ങുന്നു...', 'The auction floor gets ready for the next player...'],
]);

/* ================================================================== randomiser */

group('randomiser.intro', 'randomiser.intro', ANY, 'rising', [
  ['ഇനി റാൻഡമൈസർ!', 'Now, the randomiser!'],
  ['ഭാഗ്യപരീക്ഷണത്തിന്റെ സമയം!', 'Time to test our luck!'],
  ['ബാക്കിയുള്ളവർക്ക് ഇനി നറുക്കെടുപ്പ്!', 'A draw for the players still waiting!'],
  ['ഇനി ഭാഗ്യം തീരുമാനിക്കും!', 'Now luck decides!'],
  ['നറുക്കെടുപ്പ് തുടങ്ങുന്നു!', 'The draw begins!'],
]);
group('randomiser.reveal', 'randomiser.reveal', ANY, 'calm', [
  ['പുതിയ തട്ടകം...', 'New home...'],
  ['പോകുന്നത്...', 'Off to...'],
  ['എത്തുന്നത്...', 'Landing at...'],
  ['ഭാഗ്യം കൊണ്ടെത്തിക്കുന്നത്...', 'Luck carries them to...'],
  ['ചേരുന്നത്...', 'Joining...'],
]);
group('randomiser.outro', 'randomiser.outro', ANY, 'rising', [
  ['നറുക്കെടുപ്പ് പൂർത്തിയായി!', 'The draw is complete!'],
  ['ഭാഗ്യം അതിന്റെ ജോലി ചെയ്തു!', 'Luck has done its work!'],
  ['ഇനി ടീമുകൾ റെഡി!', 'The teams are ready now!'],
  ['എല്ലാവർക്കും പുതിയ തട്ടകം!', 'A new home for everyone!'],
]);

/* ================================================================== auction status */

group('status.start', 'status.start', ANY, 'rising', [
  ['ലേലത്തിന് തിരി തെളിയുന്നു!', 'The lamp is lit: the auction begins!'],
  ['ലേലം ആരംഭിക്കുന്നു!', 'The auction is starting!'],
  ['കിക്കോഫ്! ലേലം തുടങ്ങി!', 'Kick-off! The auction is under way!'],
  ['എല്ലാവർക്കും സ്വാഗതം... ലേലം തുടങ്ങുകയാണ്!', 'Welcome, everyone... the auction is starting!'],
  ['കാത്തിരിപ്പിന് വിരാമം! ലേലം തുടങ്ങി!', 'The wait is over! The auction has begun!'],
]);
group('status.pause', 'status.pause', ANY, 'calm', [
  ['ചെറിയൊരു ഇടവേള.', 'A short break.'],
  ['ഒന്ന് ശ്വാസമെടുക്കാം... ഇടവേള.', 'Let us take a breath... a break.'],
  ['ലേലം അൽപനേരം നിർത്തുന്നു.', 'The auction pauses for a moment.'],
  ['ഡ്രിങ്ക്സ് ബ്രേക്ക്!', 'Drinks break!'],
]);
group('status.resume', 'status.resume', ANY, 'rising', [
  ['ലേലം വീണ്ടും തുടങ്ങുന്നു!', 'The auction starts again!'],
  ['തിരിച്ചെത്തി! ലേലം തുടരുന്നു!', 'We are back! The auction continues!'],
  ['വീണ്ടും കളത്തിലേക്ക്!', 'Back onto the pitch!'],
  ['ഇടവേള കഴിഞ്ഞു!', 'The break is over!'],
]);
group('status.end', 'status.end', ANY, 'rising', [
  ['ലേലം അവസാനിച്ചു! എല്ലാവർക്കും നന്ദി!', 'The auction is over! Thank you, everyone!'],
  ['ഫൈനൽ വിസിൽ! ലേലം പൂർത്തിയായി!', 'The final whistle! The auction is complete!'],
  ['എന്തൊരു ലേലം! ഇവിടെ അവസാനിക്കുന്നു!', 'What an auction! It ends here!'],
  ['ടീമുകൾ റെഡി... ഇനി കളത്തിൽ കാണാം!', 'The teams are ready... see you on the pitch!'],
]);

/** The Malayalam phrasebook (draft v1, pending owner and native review). */
export const ML_PHRASEBOOK: Phrasebook = {
  lang: 'ml',
  version: 'ml-draft-1',
  templates,
};
