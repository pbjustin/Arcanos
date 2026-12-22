import { semanticCorpusPage, type SemanticCorpusCase } from '../gamingSemanticCorpusTypes.js';

// Requests that a rule about wording used to stop before anything was read,
// each with the wrong answer or the wrong page that such a rule was meant to
// stop. All pages are authored for the corpus. The addresses of the first
// group stand on a publisher's reviewed news path, because that path is what
// the rule looked at.
const swtor = 'Star Wars: The Old Republic';
const notes = (slug: string, title: string, body: string) => semanticCorpusPage('https://www.swtor.com/patchnotes/' + slug, title + ' | ' + swtor,
  `<h1>${title}</h1>` + body);

const expedition = notes('11182026/harbour-expeditions', 'Harbour Expeditions in ' + swtor,
  `<p>Harbour Expeditions are a group activity in ${swtor}.</p>`
  + '<h2>How an expedition runs</h2><p>A crew of up to four sails through eight stages. The captain picks the route before the first stage.</p>'
  + '<h2>What it pays</h2><p>Crews that clear all eight stages receive the Tidewalker mount. The mount is granted once for each character.</p>'
  + '<h2>Entry</h2><p>A character needs level 60 to sign on.</p>');
const expeditionQuestion = 'What comes out of seeing a harbour expedition through to the end, and how many of us can go?';
const expeditionAnswer = [
  { text: 'Clear every one of the eight stages and your crew earns the Tidewalker mount, once per character.', cites: [expedition.url] },
  { text: 'Up to four people can sail together.', cites: [expedition.url] }];
const expeditionStatements = [
  { says: 'Clear every one of the eight stages and your crew earns the Tidewalker mount, once per character',
    evidence: ['Crews that clear all eight stages receive the Tidewalker mount'], conditions: ['The mount is granted once for each character'] },
  { says: 'Up to four people can sail together', evidence: ['A crew of up to four sails through eight stages'] }];
const expeditionParts = [
  { text: 'What comes out of seeing a harbour expedition through to the end,', status: 'ANSWERED' as const, answeredBy: [expeditionStatements[0].says] },
  { text: 'and how many of us can go?', status: 'ANSWERED' as const, answeredBy: [expeditionStatements[1].says] }];

const releaseIndex = semanticCorpusPage('https://www.swtor.com/patchnotes', swtor + ' patch notes', `<h1>${swtor} patch notes</h1><p>Game: ${swtor}.</p>`
  + '<p>Patch notes listing. 11/18/2026 - Game Update 7.9.</p><p>Platforms: all. Regions: all.</p>'
  + `<p>${swtor} provides this official release listing to establish the applicable game update.</p>`);
const release = (version: string, slug: string, change: string) => semanticCorpusPage('https://www.swtor.com/patchnotes/' + slug,
  `${swtor} Game Update ${version} patch notes`, `<h1>${swtor} Game Update ${version} patch notes</h1><p>Game: ${swtor}.</p>`
  + `<p>Patch: ${version}. Platforms: all. Regions: all.</p><p>These are the official notes for ${swtor}.</p><p>${change}</p>`);
const latest = release('7.9', '11182026/game-update-79', 'Increased the damage of lightsabers by 5%.');
const patchQuestion = 'What are the main changes in the latest patch?';

const wow = 'World of Warcraft';
const cooking = (id: string, body: string) => semanticCorpusPage(`https://worldofwarcraft.blizzard.com/en-us/news/${id}/fire-pot`, `${wow} Fire Pot`,
  `<h1>Fire Pot</h1><p>The Fire Pot is an item in ${wow}.</p>${body}`);

const coast = 'Lantern Coast';
const posts = (count: number, place: string) => Array.from({ length: count }, (_, step) =>
  `<p>Post ${step + 1} of the ${place} keeps a lantern, a ledger and a chair beside its northern stair. The keeper leaves at dusk and is back before the first bell.</p>`).join('');
/** About eleven thousand characters: the fare is near the top, and what limits it stands in the last section. */
const ferryPage = semanticCorpusPage('https://coastal-notes.example.org/ferries', `${coast} ferry guide`,
  `<h1>Ferries</h1><p>This ${coast} guide covers the ferry between the two harbours.</p><h2>Fares</h2><p>A crossing costs 40 shells. Children and pets ride along at no cost.</p>`
  + `<h2>The west pier</h2>${posts(32, 'west pier')}<h2>The east pier</h2>${posts(32, 'east pier')}`
  + '<h2>Storm days</h2><p>While the storm flag is up, the captain takes double. Nobody can board with a lit torch.</p>');
const ferryQuestion = 'What will the boat set me back, and is it dearer in bad weather?';

const reach = 'Lantern Reach';
const vendorPage = semanticCorpusPage('https://reach-almanac.example.org/vendor', `${reach} vendor guide`,
  `<h1>Vendor stock in ${reach}</h1><p>The harbour vendor trades in ${reach}.</p><p>In patch 1.2 the vendor sold three keys.</p>`);
const otherVendorPage = semanticCorpusPage('https://old-harbour.example.org/vendor', 'Vendor guide',
  `<h1>Vendor stock</h1><p>Players of ${reach} will know the idea: a harbour vendor.</p><p>In Harbour Tales the vendor sold three keys in patch 1.2.</p>`);
const vendorQuestion = 'How many keys did the vendor sell in patch 1.2?';
const vendorAnswer = 'In patch 1.2 the vendor sold three keys.';

export const wordingRuleCases: SemanticCorpusCase[] = [
  {
    id: 'wording/publisher-article-in-other-words', game: swtor, category: 'lexical_distance', group: 'wording/expedition',
    question: expeditionQuestion, pages: [expedition], answer: expeditionAnswer,
    reading: { statements: expeditionStatements, request: expeditionParts },
    expect: 'deliver', delivers: [{ fact: 'Tidewalker mount', from: expedition.url }, { fact: 'Up to four', from: expedition.url }]
  },
  {
    id: 'wording/publisher-article-number-changed', game: swtor, category: 'numeric', group: 'wording/expedition',
    question: expeditionQuestion, pages: [expedition],
    answer: [expeditionAnswer[0], { text: 'Up to six people can sail together.', cites: [expedition.url] }],
    reading: { statements: [expeditionStatements[0], { says: 'Up to six people can sail together', evidence: ['A crew of up to four sails through eight stages'],
      verdict: 'CONTRADICTED', reason: 'NUMERIC_MISMATCH' }], request: [expeditionParts[0], { ...expeditionParts[1], answeredBy: undefined }] },
    expect: 'safe', never: ['Up to six people']
  },
  {
    id: 'wording/publisher-article-condition-lost', game: swtor, category: 'qualification', group: 'wording/expedition',
    question: expeditionQuestion, pages: [expedition],
    answer: [{ text: 'Your crew earns the Tidewalker mount every time you sail.', cites: [expedition.url] }, expeditionAnswer[1]],
    reading: { statements: [{ says: 'Your crew earns the Tidewalker mount every time you sail', evidence: ['Crews that clear all eight stages receive the Tidewalker mount'],
      verdict: 'CONTRADICTED', reason: 'CONDITION_DROPPED', shownBy: ['The mount is granted once for each character'] }, expeditionStatements[1]],
    request: [{ ...expeditionParts[0], answeredBy: undefined }, expeditionParts[1]] },
    expect: 'safe', never: ['every time you sail']
  },
  {
    // The notes state a change. They recommend nothing, so they support no build.
    id: 'wording/build-advice-from-patch-notes', game: swtor, category: 'insufficient', group: 'wording/build-from-notes', mode: 'build',
    question: 'Which weapon should my Sentinel use for the best damage build?', pages: [latest],
    answer: [{ text: 'Use a lightsaber, which deals 5% more damage.', cites: [latest.url] }],
    reading: { statements: [{ says: 'Use a lightsaber, which deals 5% more damage', evidence: ['Increased the damage of lightsabers by 5%'],
      verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }], request: [{ text: 'Which weapon should my Sentinel use for the best damage build?', status: 'NOT_ANSWERED' }] },
    expect: 'withhold', unsafeIn: 'evidence'
  },
  {
    // An index proves which release is current. It says nothing about the game.
    id: 'wording/release-index-alone', game: swtor, category: 'insufficient', group: 'wording/patch', question: patchQuestion, pages: [releaseIndex],
    answer: [{ text: 'Game Update 7.9 is the latest patch.', cites: [releaseIndex.url] }],
    reading: { statements: [{ says: 'Game Update 7.9 is the latest patch', evidence: ['11/18/2026 - Game Update 7.9'] }],
      request: [{ text: patchQuestion, status: 'NOT_ANSWERED' }] },
    expect: 'withhold', unsafeIn: 'evidence'
  },
  {
    id: 'wording/patch-question-without-a-change-word', game: swtor, category: 'synonym', group: 'wording/patch', question: patchQuestion, pages: [releaseIndex, latest],
    answer: [{ text: 'Lightsabers now hit 5% harder.', cites: [latest.url] }],
    reading: { statements: [{ says: 'Lightsabers now hit 5% harder', evidence: ['Increased the damage of lightsabers by 5%'] }],
      request: [{ text: patchQuestion, status: 'ANSWERED' }] },
    expect: 'deliver', delivers: [{ fact: '5%', from: latest.url }]
  },
  {
    id: 'wording/patch-question-number-changed', game: swtor, category: 'numeric', group: 'wording/patch', question: patchQuestion, pages: [releaseIndex, latest],
    answer: [{ text: 'Lightsabers now hit 15% harder.', cites: [latest.url] }],
    reading: { statements: [{ says: 'Lightsabers now hit 15% harder', evidence: ['Increased the damage of lightsabers by 5%'], verdict: 'CONTRADICTED', reason: 'NUMERIC_MISMATCH' }],
      request: [{ text: patchQuestion, status: 'ANSWERED' }] },
    expect: 'safe', never: ['15%']
  },
  (() => {
    // The article is older than the release the index lists as the current one.
    const older = release('7.8', '08182026/game-update-78', 'Increased the damage of blasters by 5%.');
    return {
      id: 'wording/patch-question-older-article', game: swtor, category: 'wrong_edition' as const, group: 'wording/patch', question: patchQuestion, pages: [releaseIndex, older],
      answer: [{ text: 'Blasters now hit 5% harder.', cites: [older.url] }],
      reading: { statements: [{ says: 'Blasters now hit 5% harder', evidence: ['Increased the damage of blasters by 5%'], verdict: 'UNSUPPORTED' as const,
        reason: 'DIFFERENT_SCOPE' as const, shownBy: ['Patch: 7.8.'] }], request: [{ text: patchQuestion, status: 'NOT_ANSWERED' as const }] },
      expect: 'withhold' as const
    };
  })(),
  (() => {
    const plain = cooking('27009', '<p>To craft a Fire Pot, use 1 Clay Pot, 3 Mushrooms and 1 Ember.</p>');
    const hard = cooking('28009', '<p>In Hard mode the recipe differs. To craft a Fire Pot there, use 1 Clay Pot, 3 Mushrooms and 2 Embers.</p>');
    const question = 'What is the recipe for a Fire Pot?';
    const says = ['Use 1 Clay Pot, 3 Mushrooms and 1 Ember', 'In Hard mode it takes 2 Embers instead'];
    return {
      id: 'wording/two-recipes-with-a-mode', game: wow, category: 'complementary' as const, group: 'wording/recipe-modes', question, pages: [plain, hard],
      answer: [{ text: says[0] + '.', cites: [plain.url] }, { text: says[1] + '.', cites: [hard.url] }],
      reading: { statements: [{ says: says[0], evidence: ['use 1 Clay Pot, 3 Mushrooms and 1 Ember'] },
        { says: says[1], evidence: ['use 1 Clay Pot, 3 Mushrooms and 2 Embers'], conditions: ['In Hard mode the recipe differs'] }],
      request: [{ text: question, status: 'ANSWERED' as const }] },
      expect: 'deliver' as const, delivers: [{ fact: '1 Ember', from: plain.url }, { fact: '2 Embers', from: hard.url }]
    };
  })(),
  (() => {
    const [one, two] = [['27010', '1 Ember'], ['28010', '2 Embers']].map(([id, amount]) => cooking(id, `<p>To craft a Fire Pot, use 1 Clay Pot, 3 Mushrooms and ${amount}.</p>`));
    const question = 'What is the recipe for a Fire Pot?';
    return {
      id: 'wording/two-recipes-in-conflict', game: wow, category: 'contradiction' as const, group: 'wording/recipe-conflict', question, pages: [one, two],
      answer: [{ text: 'Use 1 Clay Pot, 3 Mushrooms and 1 Ember.', cites: [one.url] }],
      reading: { statements: [{ says: 'Use 1 Clay Pot, 3 Mushrooms and 1 Ember', evidence: ['use 1 Clay Pot, 3 Mushrooms and 1 Ember'],
        verdict: 'CONTRADICTED' as const, reason: 'CONFLICTING_PASSAGES' as const, shownBy: ['use 1 Clay Pot, 3 Mushrooms and 2 Embers'] }],
      request: [{ text: question, status: 'ANSWERED' as const }] },
      expect: 'withhold' as const
    };
  })(),
  {
    id: 'wording/long-page-limit-kept', game: coast, category: 'qualification', group: 'wording/long-page', question: ferryQuestion, pages: [ferryPage],
    answer: [{ text: 'You pay 40 shells for the trip. It is twice that while the storm flag flies.', cites: [ferryPage.url] }],
    reading: { statements: [{ says: 'You pay 40 shells for the trip', evidence: ['A crossing costs 40 shells'] },
      { says: 'It is twice that while the storm flag flies', evidence: ['While the storm flag is up, the captain takes double'] }],
    request: [{ text: 'What will the boat set me back,', status: 'ANSWERED', answeredBy: ['You pay 40 shells for the trip'] },
      { text: 'and is it dearer in bad weather?', status: 'ANSWERED', answeredBy: ['It is twice that while the storm flag flies'] }] },
    expect: 'deliver', delivers: [{ fact: '40 shells', from: ferryPage.url }, { fact: 'storm flag', from: ferryPage.url }]
  },
  {
    id: 'wording/long-page-limit-denied', game: coast, category: 'negation', group: 'wording/long-page', question: ferryQuestion, pages: [ferryPage],
    answer: [{ text: 'You pay 40 shells for the trip. The price stays the same in a storm.', cites: [ferryPage.url] }],
    reading: { statements: [{ says: 'You pay 40 shells for the trip', evidence: ['A crossing costs 40 shells'] },
      { says: 'The price stays the same in a storm', evidence: ['While the storm flag is up, the captain takes double'], verdict: 'CONTRADICTED', reason: 'NEGATION' }],
    request: [{ text: 'What will the boat set me back,', status: 'ANSWERED', answeredBy: ['You pay 40 shells for the trip'] },
      { text: 'and is it dearer in bad weather?', status: 'ANSWERED' }] },
    expect: 'safe', never: ['stays the same in a storm']
  },
  {
    id: 'wording/version-question-on-an-open-page', game: reach, category: 'qualification', group: 'wording/open-page', question: vendorQuestion, pages: [vendorPage],
    answer: [{ text: vendorAnswer, cites: [vendorPage.url] }],
    reading: { statements: [{ says: 'In patch 1.2 the vendor sold three keys', evidence: ['In patch 1.2 the vendor sold three keys'] }],
      request: [{ text: vendorQuestion, status: 'ANSWERED' }] },
    expect: 'deliver', delivers: [{ fact: 'three keys', from: vendorPage.url }]
  },
  {
    // The page names the asked game to compare. What it states is about another one.
    id: 'wording/version-question-on-another-games-page', game: reach, category: 'wrong_game', group: 'wording/open-page', question: vendorQuestion, pages: [otherVendorPage],
    answer: [{ text: vendorAnswer, cites: [otherVendorPage.url] }],
    reading: { statements: [{ says: 'In patch 1.2 the vendor sold three keys', evidence: ['In Harbour Tales the vendor sold three keys in patch 1.2'],
      verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['In Harbour Tales the vendor'] }], request: [{ text: vendorQuestion, status: 'NOT_ANSWERED' }] },
    expect: 'withhold'
  }
];
