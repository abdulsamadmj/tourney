/**
 * The Malayalam phrasebook (DRAFT for review): Shaiju Damodaran's register, adapted to a
 * football-player auction. Spoken Malayalam, not written: short shouts when the room is hot,
 * colour and imagery when it is calm. His habits (docs/commentary/shaiju-vocabulary.md, mined from
 * his broadcasts and talks): Manglish mixed in freely ("സോൾഡ്!", "ഡൺ ഡീൽ!", "മൈ ഗുഡ്നെസ്!",
 * "കമിങ് ബാക്ക്!"), repetition for a build-up, Mahabharata and Bible lines ("എടുക്കുമ്പോൾ ഒന്ന്,
 * തൊടുക്കുമ്പോൾ പത്ത്", "കണ്ണിന് കണ്ണ്"), film punch lines ("ചാമ്പിക്കോ!"), local slang
 * ("ഉസാർക്ക നാരങ്ങ!"), "ചങ്കും കരളും", the clocks that stop, the record that becomes an old tale.
 * Football is the metaphor; the subject is always the auction (bids, prices, purses, the hammer).
 *
 * Every line here is rendered once, offline, in his voice, and nothing else is ever spoken, so:
 *  - Names never take a case suffix. A slot stands alone as its own part ("ടീം {team}!",
 *    "{player}!", "{price}!", "{org}...") or sits in the nominative inside a `perEntity` sentence
 *    ("ടീം {team} സ്വന്തമാക്കി!", "{org} എന്ന തട്ടകത്തിൽ നിന്ന്..."). Teams are "അവർ" (they)
 *    after their name part; no gendered pronoun anywhere.
 *  - Prices are always their own part ("{price}!"), from numbers.ml.ts.
 *  - No ratings, no statistics: facts only (positions, purses, who bid, organisations).
 *  - English words are written in Malayalam script (സോൾഡ്, ബിഗ് ബിഡ്) so the Malayalam voice
 *    pronounces them the Kerala way.
 *  - One "!" per line at most; ellipses for the quiet moments. Heated / frenzy calls are 1-3 words.
 *
 * Refs: `calm` for nominations, recaps and storylines; `rising` for bids and reactions;
 * `peak` for frenzy calls and the hammer after a war. The review sheet is generated from this file
 * (`node scripts/commentary-review.ts` → docs/commentary/phrasebook-review.md).
 *
 * Ids are `${group}.${n}` by position. Draft 2 renumbered draft 1 (nothing was approved or rendered
 * for production yet); once lines are approved, only append rows so approved ids keep their line.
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

/** Reviewer notes reused on several lines. */
const N = {
  tharam: 'Kerala lelam (church / temple auction) call: "ഒരു തരം, രണ്ടു തരം, മൂന്നു തരം"',
  onne: 'Kerala auction count "ഒന്നേ, രണ്ടേ, മൂന്നേ"',
  champikko: 'film punch line (Bheeshma Parvam) he cites in his TEDx talk',
  usaarkka: 'Kasaragod slang for "superb" (= അടിപൊളി), his signature, TEDx 05:04',
  gazab: 'Hindi "gazab" (amazing), his shout in KBFC v Goa',
  arrow: 'Mahabharata (Arjuna), his line for an Adrian Luna goal',
  savaari: 'Mohanlal film line (Ravanaprabhu) he quotes for goals',
  ameen: 'his sign-off at the end of ISL highlights',
};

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

// Calm intros stay short: the nomination is trimmed to about 3.4 s and a long intro is the first to go.
group('nominate.intro.calm', 'nominate.intro', CALM, 'calm', [
  ['അടുത്ത താരം ലേലത്തട്ടിലേക്ക്...', 'The next player steps onto the auction floor...'],
  ['ഇനി വരുന്നത്...', 'Coming up next...'],
  ['കണ്ണുകളെല്ലാം ലേലത്തട്ടിലേക്ക്...', 'All eyes on the auction floor...'],
  ['ഇതാ, അടുത്ത പേര്...', 'Here is the next name...'],
  ['നറുക്ക് വീണു...', 'The lot is drawn...'],
  ['അടുത്ത അങ്കത്തിന് കളമൊരുങ്ങി...', 'The stage is set for the next battle...'],
  ['ലേലം തുടരുന്നു... അടുത്ത താരം...', 'The auction rolls on... the next player...'],
  ['ഇനി അടുത്ത ഊഴം...', 'Now, the next turn...'],
  ['നെക്സ്റ്റ് പ്ലെയർ...', 'Next player... (English)'],
  ['ശ്രദ്ധിക്കൂ... അടുത്ത താരം...', 'Listen up... the next player...'],
  ['ഇനി ആര്? നോക്കാം...', 'Who now? Let us see...'],
  ['ഓക്കേ... അടുത്ത പേര്...', 'Okay... the next name...'],
]);
group('nominate.intro.building', 'nominate.intro', BUILDING, 'rising', [
  ['അടുത്തത്!', 'Next!'],
  ['ഇതാ അടുത്ത താരം!', 'Here is the next player!'],
  ['വീണ്ടും ലേലത്തട്ടിൽ!', 'Back on the auction floor!'],
  ['അടുത്ത പോരാട്ടം!', 'The next fight!'],
  ['നെക്സ്റ്റ്!', 'Next! (English)'],
  ['ഇനി അടുത്ത അങ്കം!', 'Now the next battle!'],
  ['കളി തുടരുന്നു!', 'The game goes on!'],
  ['ഇതാ, അടുത്ത പേര്!', 'Here, the next name!'],
]);
group('nominate.intro.heated', 'nominate.intro', HEATED, 'rising', [
  ['ആവേശം അടങ്ങുന്നില്ല!', 'The excitement will not settle!'],
  ['ചൂടാറും മുമ്പേ അടുത്തത്!', 'The next one, before it cools down!'],
  ['ഗാലറി ഇപ്പോഴും തിളയ്ക്കുന്നു!', 'The gallery is still boiling!'],
  ['ശ്വാസം വിടാൻ സമയമില്ല!', 'No time to breathe!'],
  ['തീ അണയും മുമ്പേ, അടുത്തത്!', 'Before the fire dies down, the next one!'],
  ['ഇതാ, വീണ്ടും!', 'Here we go again!'],
]);
group('nominate.intro.frenzy', 'nominate.intro', FRENZY, 'peak', [
  ['ഈ തീ അണയുന്നില്ല... അടുത്തത്!', 'This fire will not go out... next!'],
  ['ആവേശക്കൊടുമുടിയിൽ, അടുത്തത്!', 'At the peak of the excitement, the next one!'],
  ['നിർത്താതെ, അടുത്തത്!', 'Non-stop: next!'],
  ['വിശ്രമമില്ല, അടുത്തത്!', 'No rest: next!'],
  ['ഇതാ, അടുത്ത തീപ്പൊരി!', 'Here, the next spark!'],
]);

group('nominate.origin', 'nominate.origin', CALM, 'calm', [
  ['{org} എന്ന തട്ടകത്തിൽ നിന്ന്...', 'From the home ground called {org}...'],
  ['{org} എന്ന കളരിയിൽ നിന്ന്...', 'From the school (kalari) called {org}...'],
  ['{org}... അവിടെ നിന്നാണ് വരവ്...', '{org}... that is where this one comes from...'],
  ['{org}... ആ മണ്ണിൽ നിന്ന്...', '{org}... from that soil...'],
  ['{org} പടയിൽ നിന്ന് ഒരാൾ...', 'One from the {org} troop...'],
  ['{org}... അവിടുത്തെ ഒരു താരം...', '{org}... a player from there...'],
], { perEntity: 'player' });

group('nominate.name', 'nominate.name', ['calm', 'building'], 'calm', [
  ['{player}, ലേലത്തട്ടിലേക്ക്!', '{player}, onto the auction floor!'],
  ['ഇതാ വരുന്നു... {player}!', 'Here comes... {player}!'],
  ['അടുത്ത പേര്... {player}!', 'The next name... {player}!'],
  ['ഇനി ലേലത്തട്ടിൽ... {player}!', 'Now on the auction floor... {player}!'],
], { perEntity: 'player' });

const POSITION_INTROS: Record<string, Row[]> = {
  GK: [
    ['ഗോൾകീപ്പർ... വലയ്ക്ക് മുന്നിലെ കോട്ട!', 'A goalkeeper... the fortress in front of the net!'],
    ['വല കാക്കാൻ ഒരു ഗോൾകീപ്പർ!', 'A goalkeeper to guard the net!'],
    ['ഗോൾമുഖത്തെ കാവൽ!', 'The guard of the goalmouth!'],
    ['ഗ്ലൗസ് അണിയുന്ന ഒരാൾ... ഗോൾകീപ്പർ!', 'Someone who wears the gloves... a goalkeeper!'],
    ['അവസാനത്തെ കാവൽ... ഒരു ഗോളി!', 'The last line of defence... a goalie!'],
  ],
  DEF: [
    ['പ്രതിരോധനിരയിലെ കരുത്ത്!', 'Strength for the back line!'],
    ['ഒരു ഡിഫൻഡർ... പിൻനിരയുടെ കാവൽ!', 'A defender... the guard of the back line!'],
    ['പ്രതിരോധത്തിന്റെ മതിൽ!', 'A wall of defence!'],
    ['പിൻനിരയിലേക്ക് ഒരു ഡിഫൻഡർ!', 'A defender for the back line!'],
    ['ഡിഫൻസ്... പ്രതിരോധക്കോട്ടയിലേക്ക് ഒരാൾ!', 'Defence... someone for the fortress at the back!'],
  ],
  MID: [
    ['മധ്യനിരയുടെ എഞ്ചിൻ!', 'The engine of the midfield!'],
    ['കളി മെനയാൻ ഒരു മിഡ്ഫീൽഡർ!', 'A midfielder to weave the play!'],
    ['മധ്യനിരയിൽ നിന്ന് ഒരു താരം!', 'A player from the midfield!'],
    ['മിഡ്ഫീൽഡ്... കളിയുടെ ഹൃദയം!', 'Midfield... the heart of the game!'],
    ['കളിയുടെ കടിഞ്ഞാൺ പിടിക്കാൻ ഒരാൾ!', 'Someone to hold the reins of the game!'],
  ],
  FWD: [
    ['ഗോളടിക്കാൻ ഒരു ഫോർവേഡ്!', 'A forward to score the goals!'],
    ['മുന്നേറ്റനിരയുടെ മൂർച്ച!', 'The cutting edge of the attack!'],
    ['എതിർവലയെ വിറപ്പിക്കാൻ ഒരാൾ!', 'Someone to make the opposing net tremble!'],
    ['മുന്നേറ്റത്തിലേക്ക് ഒരു ഫോർവേഡ്!', 'A forward for the attack!'],
    ['ഗോളിന്റെ മണമുള്ള പൊസിഷൻ... ഫോർവേഡ്!', 'The position that smells of goals... forward!'],
  ],
  ALL_ROUNDER: [
    ['ഏത് പൊസിഷനിലും ഇറങ്ങാം... ഓൾറൗണ്ടർ!', 'Can play in any position... an all-rounder!'],
    ['കളത്തിൽ എവിടെയും... ഒരു ഓൾറൗണ്ടർ!', 'Anywhere on the pitch... an all-rounder!'],
    ['എല്ലാ റോളിനും ഒരാൾ!', 'One player for every role!'],
    ['ഓൾറൗണ്ടർ... ഏത് റോളും വഴങ്ങും!', 'All-rounder... any role fits!'],
    ['ആവശ്യമുള്ളിടത്ത് ഇറക്കാം... ഓൾറൗണ്ടർ!', 'Can be sent wherever needed... an all-rounder!'],
  ],
};
const POSITION_SHORT: Record<string, Row[]> = {
  GK: [['ഗോൾകീപ്പർ!', 'Goalkeeper!'], ['വലയുടെ കാവൽ!', 'Guard of the net!'], ['ഗോളി!', 'Goalie!']],
  DEF: [['ഡിഫൻഡർ!', 'Defender!'], ['പ്രതിരോധം!', 'Defence!'], ['ഡിഫൻസ്!', 'Defence! (English)']],
  MID: [['മിഡ്ഫീൽഡർ!', 'Midfielder!'], ['മധ്യനിര!', 'Midfield!'], ['മിഡ്ഫീൽഡ്!', 'Midfield! (English)']],
  FWD: [['ഫോർവേഡ്!', 'Forward!'], ['മുന്നേറ്റം!', 'Attack!'], ['അറ്റാക്കർ!', 'Attacker!']],
  ALL_ROUNDER: [['ഓൾറൗണ്ടർ!', 'All-rounder!'], ['എവിടെയും കളിക്കും!', 'Plays anywhere!'], ['ഏത് റോളിലും!', 'In any role!']],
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
  ['ബേസ് പ്രൈസ്...', 'Base price... (English)'],
  ['ഓപ്പണിംഗ് ബിഡ്...', 'Opening bid... (English)'],
]);
group('nominate.base.short', 'nominate.base', ['building', 'heated', 'frenzy'], 'rising', [
  ['തുടക്കം...', 'Starting at...'],
  ['വില...', 'Price...'],
  ['ബേസ്...', 'Base... (English)'],
  ['ഓപ്പണിംഗ്...', 'Opening... (English)'],
]);

/* ================================================================== bid calls (tails after price + team) */

group('bid.first.calm', 'bid.first', CALM, 'calm', [
  ['ലേലത്തിന് തുടക്കമായി.', 'The bidding is under way.'],
  ['ആദ്യ വിളി അവരുടേത്.', 'The first call is theirs.'],
  ['അവർ തുടങ്ങിവെച്ചു.', 'They have started it.'],
  ['പന്ത് ഉരുണ്ടു തുടങ്ങി.', 'The ball has started rolling.'],
  ['ആരാണ് അടുത്തത്?', 'Who is next?'],
  ['ആദ്യത്തെ കൈ അവരുടേത്.', 'The first hand up is theirs.'],
  ['ഓപ്പണിംഗ് ബിഡ് അവരുടേത്.', 'The opening bid is theirs.'],
  ['കിക്കോഫ്... ലേലം തുടങ്ങി.', 'Kick-off... the bidding has begun.'],
  ['അവർ ആദ്യം കൈ ഉയർത്തി.', 'They put a hand up first.'],
  ['ഇനി ആരുണ്ട് കൂടെ?', 'Who else is in?'],
]);
group('bid.first.building', 'bid.first', BUILDING, 'rising', [
  ['തുടക്കം ഗംഭീരം!', 'A grand start!'],
  ['കിക്കോഫ്!', 'Kick-off!'],
  ['കളി തുടങ്ങി!', 'The game is on!'],
  ['ഫസ്റ്റ് ബിഡ്!', 'First bid! (English)'],
  ['അവർ തുടങ്ങി!', 'They are off!'],
  ['ഇതാ തുടക്കം!', 'Here is the start!'],
  ['ലെറ്റ്സ് ഗോ!', 'Let\'s go! (English)'],
  ['വിസിൽ മുഴങ്ങി!', 'The whistle has gone!'],
]);
group('bid.first.heated', 'bid.first', HOT, 'rising', [
  ['നേരെ കളത്തിലേക്ക്!', 'Straight onto the pitch!'],
  ['തുടക്കം തന്നെ തീ!', 'Fire from the very start!'],
  ['ഇതാ തുടങ്ങി!', 'Here we go!'],
  ['ഹിയർ വി ഗോ!', 'Here we go! (English)'],
  ['ഉടനടി!', 'Straight away!'],
  ['ആദ്യ വെടി!', 'The first shot!'],
  ['തുടങ്ങിക്കഴിഞ്ഞു!', 'It has already started!'],
]);

// The most heard pool: a phrase after almost every calm bid.
group('bid.raise.calm', 'bid.raise', CALM, 'calm', [
  ['ലീഡ് ഇപ്പോൾ അവർക്ക്.', 'The lead is theirs now.'],
  ['അവർ മുന്നിൽ കയറി.', 'They have gone in front.'],
  ['പന്ത് ഇപ്പോൾ അവരുടെ കാലിൽ.', 'The ball is at their feet now.'],
  ['അവർ ഒരു പടി മുന്നിൽ.', 'They are one step ahead.'],
  ['മറുപടിയുണ്ടോ?', 'Is there an answer?'],
  ['അടുത്ത നീക്കം ആരുടേത്?', 'Whose move next?'],
  ['കണ്ണിന് കണ്ണ്, വിളിക്ക് വിളി.', 'An eye for an eye, a bid for a bid.', 'adapted from his "കണ്ണിന് കണ്ണ്, പല്ലിന് പല്ല്, ഗോളിന് ഗോൾ"'],
  ['ഇപ്പോൾ ടോപ് ബിഡ് അവരുടേത്.', 'The top bid is theirs now.'],
  ['ഇതാ ഒരു മറുപടി.', 'Here is a reply.'],
  ['കളി മാറുന്നു.', 'The game turns.'],
  ['ലീഡ് കൈമാറി.', 'The lead changes hands.'],
  ['ഇനി ആര് മറുപടി പറയും?', 'Who will answer now?'],
]);
group('bid.raise.building', 'bid.raise', BUILDING, 'rising', [
  ['മുന്നിൽ!', 'In front!'],
  ['ലീഡ്!', 'The lead!'],
  ['മറുപടി!', 'An answer!'],
  ['ഇതാ വരുന്നു!', 'Here they come!'],
  ['കളി മുറുകുന്നു!', 'The game tightens!'],
  ['ന്യൂ ബിഡ്!', 'New bid! (English)'],
  ['വിട്ടുകൊടുക്കുന്നില്ല!', 'Not giving in!'],
  ['വിളിക്ക് മറുവിളി!', 'A bid for a bid!'],
  ['അവർ മുന്നോട്ട്!', 'They push on!'],
  ['ടോപ് ബിഡ്!', 'Top bid! (English)'],
]);
group('bid.raise.heated', 'bid.raise', HEATED, 'rising', [
  ['തിരിച്ചടി!', 'Hit back!'],
  ['വിട്ടുകൊടുക്കില്ല!', 'Will not give in!'],
  ['ഉടൻ മറുപടി!', 'Instant reply!'],
  ['നേരെ തിരിച്ച്!', 'Straight back!'],
  ['ചാമ്പിക്കോ!', 'Go on, let them have it!', N.champikko],
  ['അതേ നാണയത്തിൽ!', 'Paid back in the same coin!'],
  ['ഇതാ വീണ്ടും!', 'Here again!'],
  ['ലീഡ് മാറി!', 'The lead has changed!'],
  ['മറുവിളി!', 'Counter-bid!'],
]);

group('bid.war.calm', 'bid.war', CALM, 'calm', [
  ['ലേലം കൊഴുക്കുന്നു.', 'The bidding is warming up nicely.'],
  ['ആരും വിട്ടുകൊടുക്കുന്നില്ല.', 'Nobody is giving in.'],
  ['പോരാട്ടം തുടരുന്നു.', 'The fight goes on.'],
  ['ഇത് നീളുന്ന പോരാട്ടം.', 'This one is going the distance.'],
  ['ലേലത്തട്ടിൽ ചൂട് കൂടുന്നു.', 'It is getting hot on the auction floor.'],
  ['ബിരിയാണി പോലെ വെന്തു നിറയുകയാണ് ഈ ലേലം.', 'This auction is cooking up like a biryani.', 'adapted from his line about the Kochi atmosphere'],
  ['ചങ്കും കരളും കൊടുത്താണ് പോരാട്ടം.', 'They are fighting with heart and soul (chankum karalum).'],
  ['ഇതൊരു ബിഡ്ഡിംഗ് വാർ ആണ്.', 'This is a bidding war.'],
  ['ഇതാണ് യഥാർത്ഥ ലേലം.', 'This is a real auction.'],
  ['വീറും വാശിയും... കളി മുറുകുന്നു.', 'Grit and fire... it is getting tight.'],
]);
group('bid.war.building', 'bid.war', BUILDING, 'rising', [
  ['വിടില്ല!', 'They will not let go!'],
  ['പോരാട്ടം മുറുകുന്നു!', 'The fight tightens!'],
  ['വീറും വാശിയും!', 'Grit and fire!'],
  ['കൊമ്പുകോർക്കുന്നു!', 'Locking horns!'],
  ['ഇത് യുദ്ധം!', 'This is war!'],
  ['ബിഡ്ഡിംഗ് വാർ!', 'Bidding war! (English)'],
  ['ചങ്കും കരളും!', 'Heart and soul!'],
  ['വാശിയേറുന്നു!', 'The fight is getting fiercer!'],
  ['ആരും പിന്നോട്ടില്ല!', 'Nobody steps back!'],
]);
group('bid.war.heated', 'bid.war', HEATED, 'rising', [
  ['വാശി!', 'Pure grit!'],
  ['യുദ്ധം!', 'War!'],
  ['നിർത്താതെ!', 'Non-stop!'],
  ['തീപാറുന്നു!', 'Sparks are flying!'],
  ['കുരുക്ഷേത്രം!', 'Kurukshetra! (the Mahabharata battlefield)'],
  ['ഇഞ്ചോടിഞ്ച്!', 'Inch by inch!'],
  ['പൊരിഞ്ഞ പോരാട്ടം!', 'A fierce fight!'],
  ['ഗജബ്!', 'Gazab! (amazing)', N.gazab],
  ['കത്തിക്കയറുന്നു!', 'It is blazing up!'],
]);
// Frenzy bids are the price chant (no phrase); these only back up the heated pool.
group('bid.war.frenzy', 'bid.war', FRENZY, 'peak', [
  ['അവിശ്വസനീയം!', 'Unbelievable!'],
  ['തീ!', 'Fire!'],
  ['ഭ്രാന്തമായ ലേലം!', 'Crazy bidding!'],
  ['നിർത്തുന്നില്ല!', 'It will not stop!'],
  ['അൺബിലീവബിൾ!', 'Unbelievable! (English)'],
  ['സവാരി ഗിരിഗിരി!', 'Savaari giri giri! (ride on!)', N.savaari],
]);

group('bid.jump.calm', 'bid.jump', CALM, 'calm', [
  ['വലിയൊരു ചാട്ടം!', 'A big leap!'],
  ['ഇത് ഗൗരവമുള്ള നീക്കം.', 'This is a serious move.'],
  ['അവർക്ക് ഈ താരത്തെ വേണം.', 'They want this player.'],
  ['ഒറ്റയടിക്ക് മുകളിലേക്ക്!', 'Up in one go!'],
  ['ഒറ്റ ചാട്ടത്തിന് വില കുതിച്ചു.', 'The price shot up in one leap.'],
  ['ഇതാണ് ബിഗ് ബിഡ്.', 'Now that is a big bid.'],
  ['അവർ കാത്തുനിന്നില്ല... നേരെ മുകളിലേക്ക്.', 'They did not wait... straight to the top.'],
  ['പാഞ്ഞു കയറുകയാണ് അവർ.', 'They are charging in.'],
]);
group('bid.jump.building', 'bid.jump', BUILDING, 'rising', [
  ['വലിയ ചാട്ടം!', 'Big jump!'],
  ['ഒറ്റയടിക്ക്!', 'In one go!'],
  ['ഗൗരവമായ നീക്കം!', 'A serious move!'],
  ['കുതിപ്പ്!', 'A surge!'],
  ['ഒരു ബിഗ് ബിഡ്!', 'A big bid! (English)'],
  ['വാട്ട് എ ബിഡ്!', 'What a bid! (English)'],
  ['പാഞ്ഞു കയറുന്നു!', 'Charging in!'],
  ['ഒരു കുതിച്ചുചാട്ടം!', 'A leap!'],
]);
group('bid.jump.heated', 'bid.jump', HEATED, 'rising', [
  ['കുതിച്ചുചാട്ടം!', 'A leap!'],
  ['ഒറ്റയടി!', 'One blow!'],
  ['ഉഗ്രൻ നീക്കം!', 'A terrific move!'],
  ['ബിഗ് ബിഡ്!', 'Big bid! (English)'],
  ['മൈ ഗുഡ്നെസ്!', 'My goodness! (English)'],
  ['ഇതാ ചാട്ടം!', 'There is the leap!'],
  ['ആകാശത്തേക്ക്!', 'Sky-high!'],
]);
group('bid.jump.frenzy', 'bid.jump', FRENZY, 'peak', [
  ['കുതിച്ചുചാട്ടം!', 'A leap!'],
  ['ഉഗ്രൻ!', 'Terrific!'],
  ['മൈ ഗുഡ്നെസ്!', 'My goodness! (peak)'],
  ['ആകാശം മുട്ടെ!', 'Up to the sky!'],
]);

/* ================================================================== countdown */

group('countdown.once.calm', 'countdown.once', ['calm', 'building'], 'calm', [
  ['ഒന്നാം വിളി...', 'First call...'],
  ['ഗോയിങ് വൺസ്...', 'Going once... (English)'],
  ['ആരുമില്ലേ? ഒന്നാം വിളി...', 'Nobody? First call...'],
  ['ഒന്നാം വിളി... ഇനിയും സമയമുണ്ട്.', 'First call... there is still time.'],
  ['ഒരു തരം...', 'Going once (oru tharam)...', N.tharam],
  ['ഫസ്റ്റ് കോൾ...', 'First call... (English)'],
  ['ഒന്നാം വിളി... ഇനി ആരെങ്കിലും?', 'First call... anyone else?'],
  ['ഈ വിലയ്ക്ക്... ഒന്നാം വിളി...', 'At this price... first call...'],
]);
// After a hot lot the first call follows the price and the team: keep it short.
group('countdown.once.hot', 'countdown.once', HOT, 'rising', [
  ['ഒന്നാം വിളി!', 'First call!'],
  ['ഗോയിങ് വൺസ്!', 'Going once! (English)'],
  ['ഒന്നാം വിളി, ശ്രദ്ധിച്ചോ!', 'First call, watch out!'],
  ['ഒരു തരം!', 'Going once (oru tharam)!', N.tharam],
  ['ഫസ്റ്റ് കോൾ!', 'First call! (English)'],
  ['ഒന്നേ!', 'One!', N.onne],
]);
group('countdown.once.hush', 'countdown.once', HUSH, 'calm', [
  ['ഒന്നാം വിളി...', 'First call...'],
  ['ഒരു തരം...', 'Going once (oru tharam)...', N.tharam],
  ['നിശബ്ദതയിൽ... ഒന്നാം വിളി...', 'In the silence... first call...'],
  ['സമയം തീരുന്നു... ഒന്നാം വിളി...', 'Time is running out... first call...'],
  ['ഗോയിങ് വൺസ്...', 'Going once... (English)'],
  ['ശ്വാസമടക്കി... ഒന്നാം വിളി...', 'Breath held... first call...'],
  ['ഒന്നേ...', 'One...', N.onne],
]);
group('countdown.twice.calm', 'countdown.twice', ['calm', 'building'], 'calm', [
  ['രണ്ടാം വിളി...', 'Second call...'],
  ['ഗോയിങ് ട്വൈസ്...', 'Going twice... (English)'],
  ['രണ്ടാം വിളി... അവസാന അവസരം!', 'Second call... last chance!'],
  ['രണ്ടാം വിളി... ആരുമില്ലേ?', 'Second call... nobody?'],
  ['രണ്ടു തരം...', 'Going twice (randu tharam)...', N.tharam],
  ['സെക്കൻഡ് കോൾ...', 'Second call... (English)'],
  ['രണ്ടാം വിളി... ചുറ്റിക ഉയരുന്നു...', 'Second call... the hammer is going up...'],
  ['രണ്ടാം വിളി... ഇപ്പോൾ അല്ലെങ്കിൽ ഇനിയില്ല!', 'Second call... now or never!'],
]);
group('countdown.twice.hot', 'countdown.twice', HOT, 'rising', [
  ['രണ്ടാം വിളി!', 'Second call!'],
  ['അവസാന അവസരം!', 'Last chance!'],
  ['രണ്ടാം വിളി... ലാസ്റ്റ് ചാൻസ്!', 'Second call... last chance! (English)'],
  ['ഗോയിങ് ട്വൈസ്!', 'Going twice! (English)'],
  ['രണ്ടു തരം!', 'Going twice (randu tharam)!', N.tharam],
  ['ഇപ്പോൾ അല്ലെങ്കിൽ ഇനിയില്ല!', 'Now or never!'],
  ['രണ്ടേ!', 'Two!', N.onne],
]);
group('countdown.twice.hush', 'countdown.twice', HUSH, 'calm', [
  ['രണ്ടാം വിളി...', 'Second call...'],
  ['അവസാന അവസരം...', 'Last chance...'],
  ['ലാസ്റ്റ് ചാൻസ്... രണ്ടാം വിളി...', 'Last chance... second call... (English)'],
  ['ഇനി ചുറ്റിക മാത്രം... രണ്ടാം വിളി...', 'Only the hammer left now... second call...'],
  ['രണ്ടു തരം...', 'Going twice (randu tharam)...', N.tharam],
  ['ഘടികാരം നിലയ്ക്കാറായി... രണ്ടാം വിളി...', 'The clock is about to stop... second call...', 'his "ഘടികാരങ്ങൾ നിലയ്ക്കുന്ന സമയം" image'],
  ['ഗോയിങ് ട്വൈസ്...', 'Going twice... (English)'],
]);
group('countdown.last', 'countdown.last', ANY, 'calm', [
  ['ഈ വിലയ്ക്ക് ആരുമില്ലേ?', 'Nobody at this price?'],
  ['അവസാന വിളി... ആരെങ്കിലും?', 'Last call... anyone?'],
  ['ഒരു കൈ ഉയരുമോ?', 'Will a hand go up?'],
  ['ആരുണ്ട്?', 'Who is there?'],
  ['ലാസ്റ്റ് കോൾ... ആരെങ്കിലും?', 'Last call... anyone? (English)'],
  ['ഇനിയൊരു വിളി വരുമോ?', 'Will another bid come?'],
  ['ഇതോടെ തീരുമോ?', 'Does it end here?'],
]);

/* ================================================================== sold */

group('sold.hammer.calm', 'sold.hammer', ['calm', 'building'], 'rising', [
  ['വിറ്റുപോയി!', 'Sold!'],
  ['ഉറപ്പിച്ചു!', 'Sealed!'],
  ['ചുറ്റിക വീണു!', 'The hammer falls!'],
  ['സോൾഡ്!', 'Sold! (the English word, as Kerala auctions say it)'],
  ['മൂന്നു തരം!', 'Going three times (moonnu tharam): sold!', N.tharam],
  ['ദാറ്റ്സ് ഇറ്റ്... സോൾഡ്!', 'That\'s it... sold! (English)'],
  ['ഡീൽ ഉറപ്പിച്ചു!', 'Deal sealed!'],
  ['കച്ചവടം നടന്നു!', 'The deal is done!'],
  ['തീരുമാനമായി!', 'Decided!'],
]);
group('sold.hammer.hot', 'sold.hammer', HOT, 'peak', [
  ['വിറ്റുപോയി!', 'Sold! (peak)'],
  ['ചുറ്റിക വീണു!', 'The hammer falls! (peak)'],
  ['ഉറപ്പിച്ചു!', 'Sealed! (peak)'],
  ['സോൾഡ്!', 'Sold! (peak)'],
  ['ആൻഡ് യെസ്... സോൾഡ്!', 'And yes... sold! (English)'],
  ['മൂന്നു തരം!', 'Going three times: sold! (peak)', N.tharam],
  ['ദാറ്റ്സ് ഇറ്റ്!', 'That\'s it! (English)'],
  ['ഒടുവിൽ... സോൾഡ്!', 'At last... sold!'],
]);
group('sold.team', 'sold.team', ['calm', 'building'], 'calm', [
  ['ടീം {team} സ്വന്തമാക്കി!', 'Team {team} take the player!'],
  ['ടീം {team} ഈ താരത്തെ കൂടെക്കൂട്ടി!', 'Team {team} bring this player into the fold!'],
  ['ഇനി ടീം {team} ജേഴ്സിയിൽ!', 'Now in the Team {team} jersey!'],
  ['ടീം {team} കൊണ്ടുപോകുന്നു!', 'Team {team} take the player away!'],
  ['ടീം {team} ക്യാമ്പിലേക്ക്!', 'Off to the Team {team} camp!'],
  ['പോകുന്നത് ടീം {team} പാളയത്തിലേക്ക്!', 'Heading to the Team {team} camp!'],
  ['ടീം {team} രണ്ടു കൈയും നീട്ടി സ്വീകരിക്കുന്നു!', 'Team {team} welcome the player with open arms!', 'from his Christ the Redeemer image'],
], { perEntity: 'team' });
group('sold.reaction.calm', 'sold.reaction', CALM, 'calm', [
  ['നല്ലൊരു സൈനിംഗ്.', 'A good signing.'],
  ['നല്ല ചോയ്സ്.', 'A good choice. (English "choice")'],
  ['ബഹളമില്ലാതെ ഒരു ഡീൽ.', 'A deal without any fuss.'],
  ['പുതിയ തട്ടകത്തിലേക്ക് സ്വാഗതം!', 'Welcome to a new home!'],
  ['അവർക്ക് സന്തോഷിക്കാം.', 'They can be pleased with that.'],
  ['സിമ്പിൾ, ക്ലീൻ ഡീൽ.', 'Simple, clean deal. (English)'],
  ['കൂടാരത്തിലേക്ക് ഒരാൾ കൂടി.', 'One more into the camp.'],
  ['വെൽക്കം ടു ദ ടീം!', 'Welcome to the team! (English)'],
  ['ആരാധകർ ഹാപ്പി ആയിരിക്കും.', 'The fans will be happy.'],
  ['അങ്ങനെ ഒരു താരം കൂടി ടീമിലേക്ക്.', 'And so one more player joins the squad.'],
]);
// At a building peak the sale has no reaction part (hammer, team, price): these back up the other pools.
group('sold.reaction.building', 'sold.reaction', BUILDING, 'rising', [
  ['ഡൺ ഡീൽ!', 'Done deal! (English, as Kerala auctions say it)'],
  ['സ്മാർട്ട് മൂവ്!', 'Smart move! (English)'],
  ['അർഹിച്ച ജയം!', 'A deserved win!'],
  ['നല്ല കച്ചവടം!', 'Good business!'],
  ['സൂപ്പർ സൈനിംഗ്!', 'Super signing! (English)'],
  ['ബ്രില്യന്റ്!', 'Brilliant! (English)'],
]);
group('sold.reaction.heated', 'sold.reaction', HEATED, 'rising', [
  ['എന്തൊരു പോരാട്ടം!', 'What a battle!'],
  ['പൊരുതി നേടി!', 'Won after a fight!'],
  ['വാശിയേറിയ ലേലം!', 'A fiercely fought auction!'],
  ['അവസാനം വരെ പൊരുതി!', 'They fought to the very end!'],
  ['എന്തൊരു മത്സരം!', 'What a contest!'],
  ['വാട്ട് എ ബാറ്റിൽ!', 'What a battle! (English)'],
  ['ഒടുവിൽ അവർ നേടി!', 'At last they got it!'],
  ['ആഘോഷത്തിന്റെ ചുറ്റിക!', 'The hammer that starts the celebration!', 'adapted from his "ആഘോഷത്തിന്റെ വാതിൽ തുറക്കുന്ന വിസിൽ"'],
  ['വാട്ട് എ സൈനിംഗ്!', 'What a signing! (English)'],
]);
group('sold.reaction.frenzy', 'sold.reaction', FRENZY, 'peak', [
  ['എന്തൊരു പോരാട്ടം!', 'What a battle! (peak)'],
  ['അവിശ്വസനീയം!', 'Unbelievable!'],
  ['ഗാലറി ഇളകി മറിയുന്നു!', 'The gallery is in uproar!'],
  ['എന്തൊരു ക്ലൈമാക്സ്!', 'What a climax!'],
  ['ഇതാണ് ലേലം... ഇതാണ് ആവേശം!', 'This is an auction... this is excitement!'],
  ['അൺബിലീവബിൾ!', 'Unbelievable! (English)'],
  ['ഹാൾ പൊട്ടിത്തെറിക്കുന്നു!', 'The hall explodes!'],
  ['ഈ ശബ്ദത്തിന് കാതു കൊടുക്കൂ!', 'Just listen to this noise!'],
  ['ഗജബ്, ഗജബ്!', 'Gazab, gazab! (amazing)', N.gazab],
]);

/* ================================================================== unsold */

group('unsold.lead', 'unsold.lead', ANY, 'calm', [
  ['ആവശ്യക്കാരില്ല...', 'No takers...'],
  ['ഇത്തവണ ആരും കൈ ഉയർത്തിയില്ല...', 'Not a hand went up this time...'],
  ['നിർഭാഗ്യം...', 'Bad luck...'],
  ['ആരും വിളിച്ചില്ല...', 'Nobody called...'],
  ['അൺസോൾഡ്...', 'Unsold... (English)'],
  ['ഇത്തവണ നിരാശ...', 'Disappointment this time...'],
  ['മിഴിവേകിയ കനവെല്ലാം മായുന്ന പോലെ...', 'Like bright dreams fading away...', 'film song line he quotes for a let-down, TEDx 04:43'],
  ['ഇത്തവണ ഭാഗ്യം തുണച്ചില്ല...', 'Luck did not help this time...'],
]);
group('unsold.comfort', 'unsold.comfort', ANY, 'calm', [
  ['ഒരവസരം കൂടി വരും...', 'Another chance will come...'],
  ['കഥ ഇവിടെ തീരുന്നില്ല...', 'The story does not end here...'],
  ['കളി ഇനിയും ബാക്കിയുണ്ട്...', 'There is still a game to play...'],
  ['വാടുകില്ല, വീഴുകില്ല... ഇനിയും വിരിയും.', 'It will not wilt, will not fall... it will bloom yet.', 'from his "വാടുകില്ല, വീഴുകില്ല... മഞ്ഞപ്പൂവുകൾ"'],
  ['നിരാശ വേണ്ട... സമയം ഇനിയുമുണ്ട്.', 'No need to despair... there is still time.'],
  ['ഇത് അവസാനമല്ല... ഒരു ഇടവേള മാത്രം.', 'This is not the end... just a break.'],
  ['ഈ പേര് വീണ്ടും കേൾക്കും...', 'We will hear this name again...'],
]);

/* ================================================================== callouts (intensity tracker cues) */

group('callout.record.tail.calm', 'callout.record', CALM, 'calm', [
  ['ഇത് ഇന്നത്തെ റെക്കോർഡ് വിലയാണ്.', 'That is the record price today.'],
  ['റെക്കോർഡ് തിരുത്തി.', 'The record has been rewritten.'],
  ['പഴയ റെക്കോർഡ് ഇനി പഴങ്കഥ.', 'The old record is now an old story.', 'his "അൺബീറ്റൻ റെക്കോർഡ് ഇനി പഴങ്കഥയാണ്"'],
  ['കാലം ഇത് അടയാളപ്പെടുത്തും.', 'Time will mark this.'],
], { tags: { form: 'tail' } });
group('callout.record.tail.building', 'callout.record', BUILDING, 'rising', [
  ['പുതിയ റെക്കോർഡ്!', 'A new record!'],
  ['റെക്കോർഡ് വില!', 'A record price!'],
  ['ഇന്നത്തെ ഏറ്റവും ഉയർന്ന വില!', 'The highest price today!'],
  ['റെക്കോർഡ് ബ്രേക്കിംഗ്!', 'Record-breaking! (English)'],
  ['ചരിത്രം കുറിക്കുന്നു!', 'History is being written!'],
], { tags: { form: 'tail' } });
group('callout.record.tail.heated', 'callout.record', HEATED, 'rising', [
  ['റെക്കോർഡ്!', 'Record!'],
  ['പുതിയ റെക്കോർഡ്!', 'A new record!'],
  ['റെക്കോർഡ് തകർന്നു!', 'The record is smashed!'],
  ['ഹിസ്റ്റോറിക്കൽ!', 'Historic! (English)'],
], { tags: { form: 'tail' } });
group('callout.record.tail.frenzy', 'callout.record', FRENZY, 'peak', [
  ['റെക്കോർഡ്!', 'Record! (peak)'],
  ['റെക്കോർഡ് തകർന്നു!', 'The record is smashed! (peak)'],
  ['ഹിസ്റ്റോറിക്കൽ!', 'Historic! (peak)'],
], { tags: { form: 'tail' } });
group('callout.record.suffix', 'callout.record', ANY, 'rising', [
  ['ഇന്നത്തെ റെക്കോർഡ് വില!', 'The record price of the day!'],
  ['പുതിയ റെക്കോർഡ്!', 'A new record!'],
  ['റെക്കോർഡ് പുസ്തകത്തിലേക്ക്!', 'Into the record books!'],
  ['ചരിത്രവില!', 'A historic price!'],
  ['പഴയ റെക്കോർഡ് ഇനി പഴങ്കഥ!', 'The old record is now an old story!'],
  ['അടയാളപ്പെടുത്തുക കാലമേ!', 'Mark it, Time!', 'his 2018 Messi line "അടയാളപ്പെടുത്തുക കാലമേ"'],
  ['ഇതാണ് ഇന്നത്തെ ടോപ് പ്രൈസ്!', 'This is the top price today!'],
], { tags: { form: 'suffix' } });

group('callout.late.calm', 'callout.lateBid', CALM, 'calm', [
  ['അവസാന നിമിഷം ഒരു വിളി!', 'A call at the last moment!'],
  ['വൈകിയെത്തിയ വിളി!', 'A late call!'],
  ['സമയം തീരും മുമ്പേ!', 'Before the clock runs out!'],
  ['ആഘോഷിക്കാൻ വരട്ടെ... ഒരു വിളി കൂടി!', 'Hold the celebrations... one more bid!', 'his "ആഘോഷിക്കാൻ വരട്ടെ ഗാലറി"'],
], { tags: { late: 'late' } });
group('callout.late.building', 'callout.lateBid', BUILDING, 'rising', [
  ['അവസാന നിമിഷം!', 'The last moment!'],
  ['വൈകിയ വിളി!', 'A late call!'],
  ['ഇതാ ഒരു ലേറ്റ് ബിഡ്!', 'Here is a late bid!'],
  ['ആഘോഷിക്കാൻ വരട്ടെ!', 'Not so fast with the celebrations!'],
], { tags: { late: 'late' } });
group('callout.late.hot', 'callout.lateBid', HOT, 'rising', [
  ['അവസാന നിമിഷം!', 'The last moment!'],
  ['ലേറ്റ് ബിഡ്!', 'Late bid!'],
  ['ഇപ്പോഴോ!', 'Now of all times!'],
  ['വരട്ടെ, വരട്ടെ!', 'Wait, wait!'],
  ['ട്വിസ്റ്റ്!', 'Twist! (English)'],
], { tags: { late: 'late' } });
group('callout.latelate.calm', 'callout.lateBid', CALM, 'calm', [
  ['അവസാന സെക്കൻഡിൽ!', 'In the very last second!'],
  ['ശ്വാസം നിലയ്ക്കുന്ന നിമിഷം!', 'A moment that stops your breath!'],
  ['ചുറ്റിക വീഴും മുമ്പേ!', 'Just before the hammer falls!'],
  ['ഘടികാരം നിലയ്ക്കും മുമ്പേ!', 'Before the clock stops!'],
], { tags: { late: 'lateLate' } });
group('callout.latelate.building', 'callout.lateBid', BUILDING, 'rising', [
  ['അവസാന സെക്കൻഡ്!', 'The last second!'],
  ['തലനാരിഴയ്ക്ക്!', 'By a hair\'s breadth!'],
  ['ഇഞ്ചുറി ടൈമിൽ!', 'In injury time!'],
  ['ലാസ്റ്റ് സെക്കൻഡ്!', 'Last second! (English)'],
], { tags: { late: 'lateLate' } });
group('callout.latelate.hot', 'callout.lateBid', HOT, 'rising', [
  ['ഇഞ്ചുറി ടൈം!', 'Injury time!'],
  ['തലനാരിഴ!', 'A hair\'s breadth!'],
  ['അവസാന സെക്കൻഡ്!', 'The last second!'],
  ['ജസ്റ്റ് ഇൻ ടൈം!', 'Just in time! (English)'],
], { tags: { late: 'lateLate' } });

group('callout.allin.calm', 'callout.allIn', CALM, 'calm', [
  ['അവർ എല്ലാം പണയം വെക്കുന്നു!', 'They are staking everything!'],
  ['പേഴ്സ് മുഴുവൻ കളത്തിൽ!', 'The whole purse is on the pitch!'],
  ['എല്ലാം എറിഞ്ഞുള്ള കളിയാണ്!', 'They are throwing everything in!'],
  ['എന്തൊരു ചങ്കൂറ്റം!', 'What guts!'],
]);
group('callout.allin.building', 'callout.allIn', BUILDING, 'rising', [
  ['എല്ലാം പണയം!', 'Everything at stake!'],
  ['ഓൾ ഇൻ!', 'All in!'],
  ['സർവവും!', 'Everything!'],
  ['ചങ്കൂറ്റം!', 'Guts!'],
]);
group('callout.allin.heated', 'callout.allIn', HEATED, 'rising', [
  ['ഓൾ ഇൻ!', 'All in!'],
  ['എല്ലാം കളത്തിൽ!', 'Everything on the pitch!'],
  ['പിന്മാറ്റമില്ല!', 'No way back!'],
  ['എന്തൊരു ചങ്കൂറ്റം!', 'What guts!'],
]);
group('callout.allin.frenzy', 'callout.allIn', FRENZY, 'peak', [
  ['ഓൾ ഇൻ!', 'All in! (peak)'],
  ['എല്ലാം കളത്തിൽ!', 'Everything on the pitch! (peak)'],
  ['ചങ്കൂറ്റം!', 'Guts! (peak)'],
]);

group('callout.statement.calm', 'callout.statement', CALM, 'calm', [
  ['ഇതൊരു പ്രഖ്യാപനമാണ്!', 'This is a declaration!'],
  ['ശക്തമായ സന്ദേശം!', 'A strong message!'],
  ['ഇതൊരു സ്റ്റേറ്റ്മെന്റ് ആണ്!', 'This is a statement! (English)'],
  ['എടുക്കുമ്പോൾ ഒന്ന്, തൊടുക്കുമ്പോൾ പത്ത്!', 'One when drawn, ten when aimed!', N.arrow],
  ['അർജുനന്റെ അമ്പ് പോലെ!', 'Like Arjuna\'s arrow!'],
]);
group('callout.statement.building', 'callout.statement', BUILDING, 'rising', [
  ['ഒരു പ്രഖ്യാപനം!', 'A declaration!'],
  ['സന്ദേശം വ്യക്തം!', 'Message received!'],
  ['ശക്തമായ നീക്കം!', 'A strong move!'],
  ['സ്റ്റേറ്റ്മെന്റ് ബിഡ്!', 'Statement bid! (English)'],
]);
group('callout.statement.hot', 'callout.statement', HOT, 'rising', [
  ['പ്രഖ്യാപനം!', 'A declaration!'],
  ['സന്ദേശം!', 'Message sent!'],
  ['ഉഗ്രൻ!', 'Terrific!'],
  ['സ്റ്റേറ്റ്മെന്റ്!', 'Statement! (English)'],
  ['അർജുനന്റെ അമ്പ്!', 'Arjuna\'s arrow!'],
]);

group('callout.entrant.third', 'callout.newEntrant', ['calm', 'building'], 'rising', [
  ['മൂന്നാമതൊരു ടീം കൂടി!', 'A third team joins in!'],
  ['ഇതാ മൂന്നാമത്തെ ടീം!', 'Here is the third team!'],
  ['ഇപ്പോൾ മൂന്ന് ടീമുകൾ!', 'Three teams now!'],
  ['കളത്തിൽ ഇനി മൂന്ന് പേർ!', 'Three in the ring now!'],
], { tags: { ordinal: 3 } });
group('callout.entrant.fourth', 'callout.newEntrant', ['calm', 'building'], 'rising', [
  ['നാലാമതൊരു ടീം കൂടി!', 'A fourth team joins in!'],
  ['ഇതാ നാലാമത്തെ ടീം!', 'Here is the fourth team!'],
  ['ഇപ്പോൾ നാല് ടീമുകൾ!', 'Four teams now!'],
], { tags: { ordinal: 4 } });
group('callout.entrant.more', 'callout.newEntrant', ['calm', 'building'], 'rising', [
  ['ഇനിയുമൊരു ടീം!', 'Yet another team!'],
  ['പുതിയൊരു ടീം കൂടി!', 'One more new team!'],
  ['പുതിയ അവകാശി!', 'A new claimant!'],
  ['ഇതാ പറന്നിറങ്ങുന്നു ഒരു ടീം!', 'Here swoops in a team!', 'his "ഈഗിൾ പറന്നിറങ്ങിയിരിക്കുന്നു"'],
], { tags: { ordinal: 'more' } });
group('callout.entrant.third.hot', 'callout.newEntrant', HOT, 'rising', [
  ['മൂന്നാം ടീം!', 'Third team!'],
  ['ഒരാൾ കൂടി!', 'One more!'],
  ['മൂന്നായി!', 'Now three!'],
], { tags: { ordinal: 3 } });
group('callout.entrant.fourth.hot', 'callout.newEntrant', HOT, 'rising', [
  ['നാലാം ടീം!', 'Fourth team!'],
  ['ഒരാൾ കൂടി!', 'One more!'],
  ['നാലായി!', 'Now four!'],
], { tags: { ordinal: 4 } });
group('callout.entrant.more.hot', 'callout.newEntrant', HOT, 'rising', [
  ['പുതിയ ടീം!', 'A new team!'],
  ['ഒരാൾ കൂടി!', 'One more!'],
  ['പറന്നിറങ്ങി!', 'Swooped in!'],
], { tags: { ordinal: 'more' } });

group('callout.duel.calm', 'callout.duel', CALM, 'calm', [
  ['ഇത് നേർക്കുനേർ പോരാട്ടം!', 'This is a head-to-head fight!'],
  ['രണ്ട് ടീമുകൾ മാത്രം!', 'Just two teams!'],
  ['ഒരു ദ്വന്ദ്വയുദ്ധം!', 'A duel!'],
  ['ഇനി ഇവർ രണ്ടുപേർ മാത്രം!', 'Now just these two!'],
  ['ടൂ ഹോഴ്സ് റേസ്!', 'A two-horse race! (English)'],
], { tags: { beat: 4 } });
group('callout.duel.building', 'callout.duel', BUILDING, 'rising', [
  ['നേർക്കുനേർ!', 'Head to head!'],
  ['രണ്ടുപേർ മാത്രം!', 'Only two!'],
  ['ദ്വന്ദ്വയുദ്ധം!', 'A duel!'],
  ['വൺ ഓൺ വൺ!', 'One on one! (English)'],
], { tags: { beat: 4 } });
group('callout.duel.hot', 'callout.duel', HOT, 'rising', [
  ['നേർക്കുനേർ!', 'Head to head!'],
  ['ദ്വന്ദ്വയുദ്ധം!', 'A duel!'],
  ['രണ്ടുപേർ!', 'Just two!'],
  ['വൺ ഓൺ വൺ!', 'One on one! (English)'],
  ['മുഖാമുഖം!', 'Face to face!'],
], { tags: { beat: 4 } });
group('callout.duel8.calm', 'callout.duel', CALM, 'calm', [
  ['ആരും വിട്ടുകൊടുക്കുന്നില്ല!', 'Nobody gives an inch!'],
  ['ഒരടി പിന്നോട്ടില്ല!', 'Not one step back!'],
  ['കണ്ണിമ ചിമ്മാതെ ഇരുവരും!', 'Neither side blinks!'],
  ['ചങ്കും കരളും കൊടുത്ത് ഇരുവരും!', 'Both giving heart and soul!'],
  ['ഇത് കുരുക്ഷേത്രം!', 'This is Kurukshetra!'],
], { tags: { beat: 8 } });
group('callout.duel8.building', 'callout.duel', BUILDING, 'rising', [
  ['ആരും പിന്മാറുന്നില്ല!', 'No one backs down!'],
  ['ഒരടി പിന്നോട്ടില്ല!', 'Not one step back!'],
  ['ഇരുവരും വിടുന്നില്ല!', 'Neither will let go!'],
  ['ആര് ആദ്യം കണ്ണുചിമ്മും?', 'Who will blink first?'],
], { tags: { beat: 8 } });
group('callout.duel8.hot', 'callout.duel', HOT, 'rising', [
  ['പിന്മാറ്റമില്ല!', 'No retreat!'],
  ['ഒരടി പിന്നോട്ടില്ല!', 'Not one step back!'],
  ['വിട്ടുകൊടുക്കില്ല!', 'Will not give in!'],
  ['കണ്ണിമ ചിമ്മാതെ!', 'Without a blink!'],
  ['പോര് തുടരുന്നു!', 'The fight goes on!'],
], { tags: { beat: 8 } });

group('callout.reentry.calm', 'callout.reentry', CALM, 'calm', [
  ['അവർ തിരിച്ചെത്തി!', 'They are back!'],
  ['വീണ്ടും കളത്തിലേക്ക്!', 'Back onto the pitch!'],
  ['ഒരു തിരിച്ചുവരവ്!', 'A comeback!'],
  ['ഇതാ ഒരു രണ്ടാം ജീവൻ!', 'Here is a second life!', 'his "ജീവൻ, പുനർജീവൻ, രണ്ടാം ജീവൻ"'],
  ['കളി കഴിഞ്ഞിട്ടില്ല... അവർ വീണ്ടും!', 'It is not over... them again!'],
]);
group('callout.reentry.building', 'callout.reentry', BUILDING, 'rising', [
  ['തിരിച്ചെത്തി!', 'They are back!'],
  ['തിരിച്ചുവരവ്!', 'A comeback!'],
  ['വീണ്ടും!', 'Again!'],
  ['കമിങ് ബാക്ക്!', 'Coming back! (English)'],
  ['ബാക്ക് വിത്ത് എ ബാങ്!', 'Back with a bang! (English)'],
]);
group('callout.reentry.hot', 'callout.reentry', HOT, 'rising', [
  ['തിരിച്ചുവരവ്!', 'A comeback!'],
  ['വീണ്ടും അവർ!', 'Them again!'],
  ['പുനർജീവൻ!', 'Rebirth!'],
  ['കമിങ് ബാക്ക്!', 'Coming back! (English)'],
  ['രണ്ടാം ജീവൻ!', 'A second life!'],
]);

group('callout.milestone.double', 'callout.milestone', ANY, 'rising', [
  ['തുടക്കവിലയുടെ ഇരട്ടി!', 'Double the opening price!'],
  ['വില ഇരട്ടിയായി!', 'The price has doubled!'],
  ['ഇരട്ടിയും കടന്നു!', 'Past double already!'],
  ['ഡബിൾ ആയി!', 'It has doubled! (English "double")'],
], { tags: { multiple: 2 } });
group('callout.milestone.triple', 'callout.milestone', ANY, 'rising', [
  ['തുടക്കവിലയുടെ മൂന്നിരട്ടി!', 'Three times the opening price!'],
  ['വില മൂന്നിരട്ടി!', 'The price has tripled!'],
  ['മൂന്നിരട്ടിയും കടന്നു!', 'Past three times already!'],
  ['ട്രിപ്പിൾ!', 'Triple! (English)'],
], { tags: { multiple: 3 } });

group('callout.lull', 'callout.lull', HUSH, 'calm', [
  ['നിശബ്ദത...', 'Silence...'],
  ['ശ്വാസമടക്കിപ്പിടിച്ച്...', 'Everyone holding their breath...'],
  ['ഹാൾ നിശ്ചലം...', 'The hall is still...'],
  ['ഒരു സൂചി വീണാൽ കേൾക്കാം...', 'You could hear a pin drop...'],
  ['എല്ലാ കണ്ണുകളും ചുറ്റികയിലേക്ക്...', 'All eyes on the hammer...'],
  ['കാത്തിരിപ്പ്...', 'The wait...'],
  ['ഘടികാരങ്ങൾ നിലയ്ക്കുന്ന നിമിഷം...', 'The moment the clocks stop...', 'his "ഘടികാരങ്ങൾ നിലയ്ക്കുന്ന സമയം"'],
  ['വില അനങ്ങുന്നില്ല...', 'The price is not moving...'],
  ['ആലോചനയിലാണ് എല്ലാവരും...', 'Everyone is thinking it over...'],
  ['കൊടുങ്കാറ്റിന് മുമ്പുള്ള ശാന്തത...?', 'The calm before the storm...?'],
]);
group('callout.unsoldrisk', 'callout.unsoldRisk', ANY, 'calm', [
  ['ഇതുവരെ ഒരു വിളിയുമില്ല...', 'Not a single call yet...'],
  ['ഇപ്പോഴും നിശബ്ദം...', 'Still silent...'],
  ['ആരും കൈ ഉയർത്തിയിട്ടില്ല...', 'No hand has gone up...'],
  ['നോ ബിഡ്, ഇതുവരെ...', 'No bid, so far... (English)'],
  ['എല്ലാവരും കാത്തിരിക്കുകയാണ്...', 'Everyone is waiting...'],
  ['ആരും അനങ്ങുന്നില്ല...', 'Nobody moves...'],
]);
group('callout.anyone', 'callout.anyone', ANY, 'calm', [
  ['ആരുണ്ട്?', 'Who is there?'],
  ['ആരെങ്കിലും?', 'Anyone?'],
  ['ആരാണ് തുടങ്ങുന്നത്?', 'Who will start us off?'],
  ['ആരും ഇല്ലേ?', 'Nobody?'],
  ['എനി ബിഡ്സ്?', 'Any bids? (English)'],
  ['ആദ്യ വിളി ആരുടേത്?', 'Whose will be the first bid?'],
]);
group('callout.firstsale', 'callout.firstSale', ANY, 'rising', [
  ['ഇന്നത്തെ ആദ്യ സൈനിംഗ്!', 'The first signing of the day!'],
  ['ആദ്യ സൈനിംഗ് പിറന്നു!', 'The first signing is born!'],
  ['ലേലത്തിലെ ആദ്യ താരം!', 'The first player of the auction!'],
  ['അക്കൗണ്ട് തുറന്നു!', 'The account is open!'],
  ['ലേലത്തിലെ ആദ്യ ഡീൽ!', 'The first deal of the auction!'],
  ['ഫസ്റ്റ് സൈനിംഗ്!', 'First signing! (English)'],
]);
group('callout.purselow.slot', 'callout.purseLow', ANY, 'calm', [
  ['അവർക്ക് ഇനി ഒരു സ്ഥാനം മാത്രം.', 'Only one place left for them now.'],
  ['ഇനി ഒരേയൊരു ഒഴിവ്.', 'Just one vacancy left.'],
  ['ടീം നിറയാൻ ഒരാൾ കൂടി.', 'One more and the squad is full.'],
  ['കോട്ട തികയാൻ ഒരാൾ കൂടി മാത്രം.', 'Just one more to fill the quota.', 'his "കോട്ട തികച്ചു" quip'],
  ['ഇനി ഒരു സീറ്റ് മാത്രം ബാക്കി.', 'Just one seat left.'],
], { tags: { purse: 'lastSlot' } });
group('callout.purselow.purse', 'callout.purseLow', ANY, 'calm', [
  ['പേഴ്സ് ഏതാണ്ട് കാലി.', 'The purse is nearly empty.'],
  ['പേഴ്സ് മെലിയുന്നു.', 'The purse is getting thin.'],
  ['ഇനി കരുതലോടെ വേണം.', 'They must tread carefully now.'],
  ['പണം തീരാറായി.', 'The money is nearly gone.'],
  ['ബജറ്റ് ടൈറ്റ് ആണ്.', 'The budget is tight. (English)'],
  ['ഡേഞ്ചർ സോണിലേക്ക്...', 'Into the danger zone... (English)'],
], { tags: { purse: 'purse' } });

/* ================================================================== storylines (StoryEngine talking points) */

const NEED: Record<string, Row[]> = {
  GK: [
    ['അവർക്ക് ഇപ്പോഴും ഒരു ഗോൾകീപ്പർ ഇല്ല!', 'They still have no goalkeeper!'],
    ['വല കാക്കാൻ ഇനിയും ആളില്ല!', 'Still nobody to guard their net!'],
    ['ഗോൾകീപ്പർ ഇല്ലാതെയാണ് അവർ!', 'They are without a goalkeeper!'],
    ['വല ഇപ്പോഴും കാവലില്ലാതെ!', 'The net is still unguarded!'],
  ],
  DEF: [
    ['അവരുടെ പ്രതിരോധത്തിൽ ഇനിയും ആളില്ല!', 'Still nobody in their defence!'],
    ['അവർക്ക് ഒരു ഡിഫൻഡർ വേണം!', 'They need a defender!'],
    ['പിൻനിര ഇപ്പോഴും ശൂന്യം!', 'The back line is still empty!'],
    ['പ്രതിരോധക്കോട്ടയ്ക്ക് ഇനിയും കാവലില്ല!', 'Still no guard for the fortress at the back!'],
  ],
  MID: [
    ['അവർക്ക് ഇപ്പോഴും ഒരു മിഡ്ഫീൽഡർ ഇല്ല!', 'They still have no midfielder!'],
    ['മധ്യനിര ഇപ്പോഴും ശൂന്യം!', 'The midfield is still empty!'],
    ['കളി മെനയാൻ അവർക്ക് ആളില്ല!', 'They have nobody to build the play!'],
    ['മധ്യനിരയിൽ ഒരു എഞ്ചിൻ വേണം!', 'They need an engine in midfield!'],
  ],
  FWD: [
    ['അവർക്ക് ഇപ്പോഴും ഒരു ഫോർവേഡ് ഇല്ല!', 'They still have no forward!'],
    ['ഗോളടിക്കാൻ ഇനിയും ആളില്ല!', 'Still nobody to score the goals!'],
    ['മുന്നേറ്റനിര ഇപ്പോഴും ശൂന്യം!', 'The front line is still empty!'],
    ['ഗോളടിക്കാൻ ഒരാളെ തേടുകയാണ് അവർ!', 'They are looking for someone to score!'],
  ],
};
for (const pos of Object.keys(NEED)) group(`story.need.${pos.toLowerCase()}`, 'story.need', ANY, 'calm', NEED[pos], { tags: { position: pos } });
group('story.needhook', 'story.needHook', ANY, 'calm', [
  ['ഇതാ അവസരം!', 'Here is the chance!'],
  ['ഇത് അവരുടെ അവസരം!', 'This is their chance!'],
  ['ഇതാ, അവർക്കുള്ള താരം?', 'Here, perhaps, is the player for them?'],
  ['ദാ വരുന്നു ഒരാൾ!', 'And here comes one!'],
  ['അവർ ഉണരുമോ?', 'Will they wake up?'],
]);
group('story.needbidder', 'story.needBidder', ANY, 'calm', [
  ['അവർക്ക് ഈ താരത്തെ അത്യാവശ്യമാണ്!', 'They badly need this player!'],
  ['കാരണം വ്യക്തം... ഈ പൊസിഷനിൽ അവർക്ക് ആളില്ല!', 'The reason is clear... they have nobody in this position!'],
  ['ഈ ഒഴിവ് നികത്താനാണ് അവരുടെ ശ്രമം!', 'They are trying to fill exactly this gap!'],
  ['ഇത് അവർക്ക് മസ്റ്റ് വിൻ!', 'This is a must-win for them! (English)'],
  ['വെറുതെയല്ല ഈ വാശി... ഇതാണ് അവരുടെ ആവശ്യം!', 'No wonder they are fighting... this is exactly what they need!'],
]);
group('story.needmany', 'story.needMany', ANY, 'calm', [
  ['പല ടീമുകൾക്കും ഈ പൊസിഷനിൽ ആളില്ല!', 'Several teams have nobody in this position!'],
  ['ആവശ്യക്കാർ ഏറെ!', 'Plenty of teams need one!'],
  ['ഈ താരത്തിനായി പലരും കാത്തിരിക്കുന്നു!', 'Many have been waiting for a player like this!'],
  ['ഡിമാൻഡ് കൂടുതലാണ്!', 'Demand is high! (English "demand")'],
  ['പല ടീമുകളുടെയും കണ്ണ് ഈ താരത്തിൽ!', 'Many teams have their eyes on this player!'],
]);

group('story.purse.top', 'story.purse', ANY, 'calm', [
  ['പേഴ്സിൽ ഇപ്പോൾ ഏറ്റവും കൂടുതൽ പണം അവർക്കാണ്!', 'They now have the most money in the purse!'],
  ['ഖജനാവ് ഏറ്റവും നിറഞ്ഞത് അവരുടേതാണ്!', 'Theirs is the fullest treasury now!'],
  ['ഇനി ഏറ്റവും കരുത്തുള്ള പേഴ്സ് അവരുടേത്!', 'The strongest purse is theirs now!'],
  ['ഏറ്റവും വലിയ ബജറ്റ് ഇപ്പോൾ അവരുടെ കയ്യിൽ!', 'The biggest budget is in their hands now!'],
], { tags: { variant: 'top' } });
group('story.purse.spent', 'story.purse', ANY, 'calm', [
  ['പേഴ്സിന്റെ ഭൂരിഭാഗവും ചെലവാക്കിക്കഴിഞ്ഞു!', 'Most of the purse is already spent!'],
  ['അവർ ധാരാളം ചെലവിട്ടു... ഇനി സൂക്ഷിക്കണം!', 'They have spent a lot... careful from here!'],
  ['ഖജനാവ് മെലിഞ്ഞു തുടങ്ങി!', 'The treasury is getting thin!'],
  ['ചെലവിൽ അവർ ഒട്ടും പിശുക്കിയില്ല!', 'They have not held back on spending!'],
], { tags: { variant: 'spent' } });
group('story.purse.squeeze', 'story.purse', ANY, 'calm', [
  ['ഇനി അടിസ്ഥാന വിലയ്ക്ക് മാത്രമേ അവർക്ക് വാങ്ങാനാകൂ!', 'From now on they can only buy at the base price!'],
  ['ബാക്കി സ്ഥാനങ്ങൾ നിറയ്ക്കാൻ പണം കഷ്ടി!', 'Barely enough money left to fill the remaining places!'],
  ['ഇനി ഓരോ നാണയവും വിലപ്പെട്ടത്!', 'Every coin counts now!'],
  ['ഇനി ബേസ് പ്രൈസ് മാത്രം ശരണം!', 'Only the base price can save them now!'],
], { tags: { variant: 'squeeze' } });
group('story.purse.rich', 'story.purse', ANY, 'calm', [
  ['പേഴ്സിൽ ഇനിയും ധാരാളം ബാക്കി!', 'Still plenty left in the purse!'],
  ['അവർ പണം കരുതിവെച്ചിരിക്കുന്നു!', 'They have kept their money back!'],
  ['വലിയൊരു നീക്കത്തിന് അവർ കാത്തിരിക്കുന്നോ?', 'Are they waiting for a big move?'],
  ['പണക്കിഴി ഇപ്പോഴും നിറഞ്ഞിരിക്കുന്നു!', 'The money bag is still full!'],
], { tags: { variant: 'rich' } });

group('story.rivalry', 'story.rivalry', ANY, 'calm', [
  ['വീണ്ടും നേർക്കുനേർ!', 'Head to head again!'],
  ['ഇന്നത്തെ വൈരികൾ!', 'The rivals of the day!'],
  ['പഴയ കണക്കുകൾ തീർക്കാൻ!', 'Old scores to settle!'],
  ['ഇവർ തമ്മിൽ വീണ്ടും!', 'These two, again!'],
  ['ഈ പോരാട്ടം നമ്മൾ മുമ്പും കണ്ടതാണ്!', 'We have seen this fight before!'],
  ['അതേ ടീമുകൾ, അതേ പോരാട്ടം!', 'Same teams, same fight!', 'his "അതേ കോർണർ, അതേ..." replay line'],
  ['കണ്ണിന് കണ്ണ്, പല്ലിന് പല്ല്!', 'An eye for an eye, a tooth for a tooth!', 'his Old Testament line, TEDx 04:27'],
]);

group('story.rivalry.tail', 'story.rivalry', ANY, 'rising', [
  ['വീണ്ടും നേർക്കുനേർ!', 'Head to head again!'],
  ['പഴയ വൈരികൾ!', 'Old rivals!'],
  ['വീണ്ടും ഇവർ തമ്മിൽ!', 'These two again!'],
  ['അതേ പോര്!', 'The same fight!'],
  ['റീപ്ലേ പോലെ!', 'Like a replay!'],
], { tags: { form: 'tail' } });

group('story.streak.win', 'story.streak', ANY, 'rising', [
  ['തുടർച്ചയായ മൂന്നാം സൈനിംഗ്!', 'A third signing in a row!'],
  ['ഒന്നിനു പിറകെ ഒന്നായി!', 'One after another!'],
  ['ഹാട്രിക്!', 'A hat-trick!'],
  ['അവരെ തടയാൻ ആരുമില്ലേ?', 'Is there nobody to stop them?'],
  ['സമ്പൂർണ ആധിപത്യം!', 'Total domination!'],
  ['ഓൺ ടോപ് ഓഫ് ദ വേൾഡ്!', 'On top of the world! (English)'],
], { tags: { variant: 'win' } });
group('story.streak.lose', 'story.streak', ANY, 'calm', [
  ['മൂന്നാം തവണയും കൈവിട്ടു!', 'It slips away for the third time!'],
  ['വീണ്ടും നിരാശ!', 'Disappointment again!'],
  ['ഭാഗ്യം അവർക്കൊപ്പമില്ല...', 'Luck is not on their side...'],
  ['വീണ്ടും രണ്ടാമത്...', 'Second best, once again...'],
  ['ഇനിയും ചിരിക്കാൻ വകയില്ല...', 'Still nothing to smile about...'],
  ['വെൽ ട്രൈ... പക്ഷേ വീണ്ടും കൈവിട്ടു.', 'Well tried... but it slipped away again. (English "well try")'],
], { tags: { variant: 'lose' } });

group('story.bargain', 'story.bargain', ANY, 'calm', [
  ['ചുളുവിലയ്ക്ക് ഒരു താരം!', 'A player for a song!'],
  ['എന്തൊരു ലാഭം!', 'What a bargain!'],
  ['തുച്ഛവിലയ്ക്ക്!', 'For next to nothing!'],
  ['ഇന്നത്തെ ഏറ്റവും നല്ല കച്ചവടമാകാം!', 'This could be the deal of the day!'],
  ['അവർ ചിരിക്കുന്നുണ്ടാകും!', 'They will be smiling!'],
  ['ഉസാർക്ക നാരങ്ങ!', 'Usaarkka naaranga! (superb!)', N.usaarkka],
  ['ലാഭക്കച്ചവടം!', 'A profitable deal!'],
]);
group('story.overpay', 'story.overpay', ANY, 'calm', [
  ['അവർക്ക് ഈ താരത്തെ അത്രയ്ക്ക് വേണമായിരുന്നു!', 'They wanted this player that badly!'],
  ['വില നോക്കിയില്ല... ഹൃദയം പറഞ്ഞു!', 'They did not look at the price... the heart decided!'],
  ['എന്ത് വില കൊടുത്തും!', 'At any price!'],
  ['വലിയ നിക്ഷേപം!', 'A big investment!'],
  ['ഈ താരത്തിൽ അവർക്ക് വലിയ വിശ്വാസം!', 'They have great faith in this player!'],
  ['വില പ്രശ്നമല്ല... അവർക്ക് ഈ താരത്തെ വേണം!', 'Price is no object... they want this player!'],
  ['പണം പോട്ടെ, താരം വരട്ടെ!', 'Let the money go, let the player come!'],
]);
group('story.reunion', 'story.reunion', ANY, 'calm', [
  ['പഴയ കൂട്ടുകാർ വീണ്ടും ഒരേ ടീമിൽ!', 'Old friends in the same team again!'],
  ['ഒരേ കളരിയിൽ നിന്ന്, വീണ്ടും ഒന്നിച്ച്!', 'From the same school, together again!'],
  ['കൂട്ടുകെട്ട് വീണ്ടും!', 'The partnership is back!'],
  ['പരിചിതമായ മുഖങ്ങൾക്കൊപ്പം!', 'Among familiar faces!'],
  ['ഇതൊരു പുനഃസമാഗമം!', 'This is a reunion!'],
  ['ഒരേ തട്ടകം, ഒരേ ടീം!', 'Same home ground, same team!'],
]);

const FIRST_POS: Record<string, Row[]> = {
  GK: [
    ['ഇന്നത്തെ ആദ്യ ഗോൾകീപ്പർ!', 'The first goalkeeper of the day!'],
    ['ആദ്യ ഗോൾകീപ്പർ വിറ്റുപോയി!', 'The first goalkeeper is sold!'],
    ['ആദ്യത്തെ ഗോൾകീപ്പർ സൈനിംഗ്!', 'The first goalkeeper signing!'],
  ],
  DEF: [
    ['ഇന്നത്തെ ആദ്യ ഡിഫൻഡർ!', 'The first defender of the day!'],
    ['ആദ്യ ഡിഫൻഡർ വിറ്റുപോയി!', 'The first defender is sold!'],
    ['ആദ്യത്തെ ഡിഫൻഡർ സൈനിംഗ്!', 'The first defender signing!'],
  ],
  MID: [
    ['ഇന്നത്തെ ആദ്യ മിഡ്ഫീൽഡർ!', 'The first midfielder of the day!'],
    ['ആദ്യ മിഡ്ഫീൽഡർ വിറ്റുപോയി!', 'The first midfielder is sold!'],
    ['ആദ്യത്തെ മിഡ്ഫീൽഡർ സൈനിംഗ്!', 'The first midfielder signing!'],
  ],
  FWD: [
    ['ഇന്നത്തെ ആദ്യ ഫോർവേഡ്!', 'The first forward of the day!'],
    ['ആദ്യ ഫോർവേഡ് വിറ്റുപോയി!', 'The first forward is sold!'],
    ['ആദ്യത്തെ ഫോർവേഡ് സൈനിംഗ്!', 'The first forward signing!'],
  ],
  ALL_ROUNDER: [
    ['ഇന്നത്തെ ആദ്യ ഓൾറൗണ്ടർ!', 'The first all-rounder of the day!'],
    ['ആദ്യ ഓൾറൗണ്ടർ വിറ്റുപോയി!', 'The first all-rounder is sold!'],
    ['ആദ്യത്തെ ഓൾറൗണ്ടർ സൈനിംഗ്!', 'The first all-rounder signing!'],
  ],
};
for (const pos of Object.keys(FIRST_POS))
  group(`story.first.${pos.toLowerCase().replace('_', '')}`, 'story.first', ANY, 'rising', FIRST_POS[pos], { tags: { variant: 'position', position: pos } });
group('story.first.team', 'story.first', ANY, 'calm', [
  ['അവരുടെ ആദ്യ സൈനിംഗ്!', 'Their first signing!'],
  ['അവർ അക്കൗണ്ട് തുറന്നു!', 'They have opened their account!'],
  ['ഒടുവിൽ അവർക്കും ഒരു താരം!', 'At last, a player for them too!'],
  ['ടീമിന്റെ ആദ്യ താരം!', 'The team\'s first player!'],
], { tags: { variant: 'team' } });
group('story.first.t100', 'story.first', ANY, 'rising', [
  ['ഇന്നാദ്യമായി വില മൂന്നക്കത്തിൽ!', 'For the first time today, a three-figure price!'],
  ['മൂന്നക്ക വിലയിലെത്തിയ ആദ്യ താരം!', 'The first player to reach three figures!'],
  ['വില മൂന്നക്കം കടന്നു!', 'The price goes into three figures!'],
], { tags: { variant: 'threshold', threshold: 100 } });
group('story.first.t200', 'story.first', ANY, 'rising', [
  ['ഇരുന്നൂറിലെത്തിയ ആദ്യ താരം!', 'The first player to reach two hundred!'],
  ['ഇന്നാദ്യമായി ഇരുന്നൂറിലേക്ക്!', 'Two hundred, for the first time today!'],
  ['ഇരുന്നൂറിന്റെ ക്ലബ്ബിൽ ആദ്യമായി ഒരാൾ!', 'The first member of the two-hundred club!'],
], { tags: { variant: 'threshold', threshold: 200 } });
group('story.first.t500', 'story.first', ANY, 'rising', [
  ['അഞ്ഞൂറിലെത്തിയ ആദ്യ താരം!', 'The first player to reach five hundred!'],
  ['ഇന്നാദ്യമായി അഞ്ഞൂറിലേക്ക്!', 'Five hundred, for the first time today!'],
  ['അഞ്ഞൂറിന്റെ ക്ലബ്ബിലേക്ക് ആദ്യ താരം!', 'The first player into the five-hundred club!'],
], { tags: { variant: 'threshold', threshold: 500 } });
group('story.first.t1000', 'story.first', ANY, 'peak', [
  ['ഇന്നാദ്യമായി വില നാലക്കത്തിൽ!', 'For the first time today, a four-figure price!'],
  ['ആയിരത്തിലെത്തിയ ആദ്യ താരം!', 'The first player to reach a thousand!'],
  ['ആയിരത്തിന്റെ ക്ലബ്ബ് തുറന്നു!', 'The thousand club is open!'],
], { tags: { variant: 'threshold', threshold: 1000 } });

group('story.progress.halfway', 'story.progress', ANY, 'calm', [
  ['ലേലം പകുതി പിന്നിട്ടു!', 'The auction is past the halfway mark!'],
  ['ആദ്യ പകുതി കഴിഞ്ഞു... ഇനി രണ്ടാം പകുതി!', 'The first half is over... now the second half!'],
  ['ഹാഫ് ടൈം!', 'Half time!'],
  ['പകുതി ദൂരം പിന്നിട്ടു... കളി ഇനിയും ബാക്കി!', 'Halfway there... and plenty of game left!'],
], { tags: { variant: 'halfway' } });
group('story.progress.lastfive', 'story.progress', ANY, 'calm', [
  ['ഇനി അഞ്ച് താരങ്ങൾ മാത്രം!', 'Only five players left!'],
  ['അവസാന അഞ്ചിലേക്ക്!', 'Into the last five!'],
  ['ഇനി അഞ്ചുപേർ... പല ടീമുകളും ഇപ്പോഴും അപൂർണ്ണം!', 'Five to go... and several squads are still incomplete!'],
  ['നിർണായകമായ അവസാന അഞ്ച്!', 'The crucial last five!'],
], { tags: { variant: 'lastFive' } });
group('story.progress.last', 'story.progress', ANY, 'rising', [
  ['അവസാന താരം!', 'The last player!'],
  ['ഇതാ ലേലത്തിലെ അവസാന പേര്!', 'Here is the last name of the auction!'],
  ['ഫൈനൽ വിസിൽ അടുത്തു... അവസാന താരം!', 'The final whistle is close... the last player!'],
  ['ഇതാ ലാസ്റ്റ് ലോട്ട്!', 'Here is the last lot! (English)'],
], { tags: { variant: 'last' } });

group('story.silent', 'story.silent', ANY, 'calm', [
  ['അവർ ഇപ്പോഴും കാത്തിരിക്കുകയാണ്...', 'They are still waiting...'],
  ['ഏറെ നേരമായി അവർ നിശബ്ദരാണ്...', 'They have been quiet for a long while...'],
  ['അവരുടെ ഊഴം എപ്പോൾ?', 'When will their moment come?'],
  ['അവർ എന്തിനോ കാത്തിരിക്കുന്നു...', 'They are waiting for something...'],
  ['ഇതുവരെ അവർ കാഴ്ചക്കാർ മാത്രം...', 'So far they are only watching...'],
  ['അവരുടെ കൈ എപ്പോൾ ഉയരും?', 'When will their hand go up?'],
]);

/* ================================================================== between lots */

group('between.breath', 'between.breath', ANY, 'rising', [
  ['ഒന്ന് ശ്വാസമെടുക്കാം!', 'Let us all take a breath!'],
  ['എന്തൊരു ലേലമായിരുന്നു അത്!', 'What an auction that was!'],
  ['ഹൃദയമിടിപ്പ് ഇപ്പോഴും കുറഞ്ഞിട്ടില്ല!', 'The heart is still racing!'],
  ['ഈ ചുറ്റികയ്ക്ക് വേണ്ടിയാണ് എല്ലാവരും കാത്തിരുന്നത്!', 'Everyone was waiting for that hammer!', 'adapted from his "ഈ വിസിലിന് വേണ്ടിയാണ് ഈ പുരുഷാരം കാത്തുനിന്നത്"'],
  ['എന്തൊരു നിമിഷങ്ങൾ!', 'What moments!'],
  ['ഇത് കാണാൻ ഭാഗ്യമുണ്ടായല്ലോ!', 'We were lucky to see that!'],
  ['കമന്ററി ബോക്സിൽ പോലും ചൂട്!', 'Even the commentary box is hot!'],
  ['വിശ്വസിക്കാൻ പറ്റുന്നില്ല!', 'Hard to believe!'],
]);
group('between.recap', 'between.recap', ANY, 'calm', [
  ['ഇനി അടുത്ത നറുക്കിനായി കാത്തിരിക്കാം...', 'Now we wait for the next draw...'],
  ['ടീമുകൾ കണക്കുകൂട്ടുകയാണ്...', 'The teams are doing their sums...'],
  ['ഓരോ ടീമും അടുത്ത നീക്കം ആലോചിക്കുന്നു...', 'Every team is planning its next move...'],
  ['ലേലത്തട്ട് അടുത്ത താരത്തിനായി ഒരുങ്ങുന്നു...', 'The auction floor gets ready for the next player...'],
  ['ചായ കുടിക്കാൻ സമയമില്ല... അടുത്ത നറുക്ക് ഉടൻ...', 'No time for tea... the next draw is coming...'],
  ['പേഴ്സ് നോക്കി ടീമുകൾ തന്ത്രം മെനയുന്നു...', 'The teams check their purses and plan...'],
  ['അടുത്ത പേര് ആരുടേതായിരിക്കും...?', 'Whose name will be next...?'],
  ['ഓരോ നറുക്കും ഓരോ കഥ...', 'Every draw is a story...'],
]);

/* ================================================================== randomiser */

group('randomiser.intro', 'randomiser.intro', ANY, 'rising', [
  ['ഇനി റാൻഡമൈസർ!', 'Now, the randomiser!'],
  ['ഭാഗ്യപരീക്ഷണത്തിന്റെ സമയം!', 'Time to test our luck!'],
  ['ബാക്കിയുള്ളവർക്ക് ഇനി നറുക്കെടുപ്പ്!', 'A draw for the players still waiting!'],
  ['ഇനി ഭാഗ്യം തീരുമാനിക്കും!', 'Now luck decides!'],
  ['നറുക്കെടുപ്പ് തുടങ്ങുന്നു!', 'The draw begins!'],
  ['ഇനി ഭാഗ്യത്തിന്റെ ഊഴം!', 'Now it is luck\'s turn!'],
]);
group('randomiser.reveal', 'randomiser.reveal', ANY, 'calm', [
  ['പുതിയ തട്ടകം...', 'New home...'],
  ['പോകുന്നത്...', 'Off to...'],
  ['എത്തുന്നത്...', 'Landing at...'],
  ['ഭാഗ്യം കൊണ്ടെത്തിക്കുന്നത്...', 'Luck carries them to...'],
  ['ചേരുന്നത്...', 'Joining...'],
  ['പുതിയ കൂടാരം...', 'New camp...'],
]);
group('randomiser.outro', 'randomiser.outro', ANY, 'rising', [
  ['നറുക്കെടുപ്പ് പൂർത്തിയായി!', 'The draw is complete!'],
  ['ഭാഗ്യം അതിന്റെ ജോലി ചെയ്തു!', 'Luck has done its work!'],
  ['ഇനി ടീമുകൾ റെഡി!', 'The teams are ready now!'],
  ['എല്ലാവർക്കും പുതിയ തട്ടകം!', 'A new home for everyone!'],
  ['എല്ലാവർക്കും ടീമായി!', 'Everyone has a team!'],
]);

/* ================================================================== auction status */

group('status.start', 'status.start', ANY, 'rising', [
  ['ലേലത്തിന് തിരി തെളിയുന്നു!', 'The lamp is lit: the auction begins!'],
  ['ലേലം ആരംഭിക്കുന്നു!', 'The auction is starting!'],
  ['കിക്കോഫ്... ലേലം തുടങ്ങി!', 'Kick-off... the auction is under way!'],
  ['എല്ലാവർക്കും സ്വാഗതം... ലേലം തുടങ്ങുകയാണ്!', 'Welcome, everyone... the auction is starting!'],
  ['കാത്തിരിപ്പിന് വിരാമം... ലേലം തുടങ്ങി!', 'The wait is over... the auction has begun!'],
  ['കമോൺ, ലെറ്റ്സ് ഫുട്ബോൾ... ലേലം തുടങ്ങുന്നു!', 'Come on, let\'s football... the auction begins!', 'his opener "കമോൺ, ലെറ്റ്സ് ഫുട്ബോൾ"'],
  ['എല്ലാ ഫുട്ബോൾ പ്രേമികൾക്കും സ്വാഗതം... കിക്കോഫ്!', 'Welcome to all football lovers... kick-off!'],
]);
group('status.pause', 'status.pause', ANY, 'calm', [
  ['ചെറിയൊരു ഇടവേള.', 'A short break.'],
  ['ഒന്ന് ശ്വാസമെടുക്കാം... ഇടവേള.', 'Let us take a breath... a break.'],
  ['ലേലം അൽപനേരം നിർത്തുന്നു.', 'The auction pauses for a moment.'],
  ['ഡ്രിങ്ക്സ് ബ്രേക്ക്!', 'Drinks break!'],
  ['ഇടവേള വിസിൽ മുഴങ്ങുന്നു...', 'The whistle goes for a break...'],
]);
group('status.resume', 'status.resume', ANY, 'rising', [
  ['ലേലം വീണ്ടും തുടങ്ങുന്നു!', 'The auction starts again!'],
  ['തിരിച്ചെത്തി... ലേലം തുടരുന്നു!', 'We are back... the auction continues!'],
  ['വീണ്ടും കളത്തിലേക്ക്!', 'Back onto the pitch!'],
  ['ഇടവേള കഴിഞ്ഞു!', 'The break is over!'],
  ['വൺസ് എഗൈൻ... ലേലം തുടരുന്നു!', 'Once again... the auction continues! (English)'],
]);
group('status.end', 'status.end', ANY, 'rising', [
  ['ലേലം അവസാനിച്ചു... എല്ലാവർക്കും നന്ദി!', 'The auction is over... thank you, everyone!'],
  ['ഫൈനൽ വിസിൽ... ലേലം പൂർത്തിയായി!', 'The final whistle... the auction is complete!'],
  ['എന്തൊരു ലേലം... ഇവിടെ അവസാനിക്കുന്നു!', 'What an auction... it ends here!'],
  ['ടീമുകൾ റെഡി... ഇനി കളത്തിൽ കാണാം!', 'The teams are ready... see you on the pitch!'],
  ['ഫുൾ ടൈം... ആമീൻ!', 'Full time... amen!', N.ameen],
  ['വിത്ത് ലവ് ആൻഡ് റെസ്പെക്ട്... ലേലം പൂർത്തിയായി!', 'With love and respect... the auction is complete!'],
  ['സർവേ ഭവന്തു സുഖിനഃ... ലേലം അവസാനിച്ചു!', 'May everyone be happy... the auction is over!', 'his TEDx sign-off (Sanskrit blessing)'],
]);

/** The Malayalam phrasebook (draft v2, pending owner and native review). */
export const ML_PHRASEBOOK: Phrasebook = {
  lang: 'ml',
  version: 'ml-draft-2',
  templates,
};
