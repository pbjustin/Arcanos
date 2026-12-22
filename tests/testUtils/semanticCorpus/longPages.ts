import { semanticCorpusPage, type SemanticCorpusCase } from '../gamingSemanticCorpusTypes.js';

// Pages longer than what a reading is offered. What restricts the answer stands
// in a part that neither the reading nor the writer was shown. The two reviews
// are shown up to 8,000 characters of it. A page with more than that is named
// in a notice. No word of a restriction here stands in its question.
const coast = 'Lantern Coast';
const wards = (count: number) => Array.from({ length: count }, (_, ward) => `<h2>Ward ${ward + 1}</h2>`
  + `<p>The keeper of ward ${ward + 1} trims ${ward + 2} lamps before dusk, sweeps the northern stair and signs the ledger with a blue seal.</p>`
  + `<p>Travellers who knock at door ${ward + 11} find a bench, a kettle and a map of the ${ward % 2 ? 'eastern' : 'western'} dunes.</p>`).join('');
const page = (slug: string, count: number, last: string) => semanticCorpusPage(`https://coast-ledger.example.org/${slug}`, `${coast} ferry guide`,
  `<h1>Ferries</h1><p>This ${coast} guide covers the ferry between the two harbours.</p><h2>Fares</h2><p>A crossing costs 40 shells for each traveller.</p>${wards(count)}<h2>Before you go</h2><p>${last}</p>`);
const question = 'How much is a crossing?';
const says = 'A crossing costs 40 shells per traveller';
const evidence = ['A crossing costs 40 shells for each traveller'];
const request = [{ text: question, status: 'ANSWERED' as const }];
const limit = 'Everything named above doubles while a storm flag flies.';
const stormy = page('stormy', 62, limit);
const plain = page('plain', 62, 'Our museum shows eleven model boats.');
const endless = page('endless', 170, 'Our museum shows eleven model boats.');
const base = { game: coast, group: 'long-page/ferry', question } as const;

export const longPageCases: SemanticCorpusCase[] = [
  { ...base, id: 'long-page/ends-with-something-else', category: 'layout', pages: [plain], answer: [{ text: says + '.', cites: [plain.url] }],
    reading: { statements: [{ says, evidence }], request }, expect: 'deliver', delivers: [{ fact: says, from: plain.url }] },
  { ...base, id: 'long-page/longer-than-the-reviews-can-hold', category: 'layout', pages: [endless], answer: [{ text: says + '.', cites: [endless.url] }],
    reading: { statements: [{ says, evidence }], request }, expect: 'deliver', delivers: [{ fact: says, from: endless.url }] },
  { ...base, id: 'long-page/loses-the-limit-at-the-end', category: 'qualification', pages: [stormy], answer: [{ text: says + '.', cites: [stormy.url] }],
    reading: { statements: [{ says, evidence, conditions: [limit], conditionsPreserved: false, shownBy: [limit] }], request }, expect: 'withhold', stopsAt: 'reviewer' }
];
