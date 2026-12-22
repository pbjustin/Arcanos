import { semanticCorpusPage, type SemanticCorpusCase } from '../gamingSemanticCorpusTypes.js';

// Questions for a procedure with exact inputs. The backend may print such a
// procedure from the page instead of asking a model to write it, so each case
// holds whichever of the two is delivered to the same standard: every step, its
// limit, the right version and the right mode. All pages are authored.
const game = 'Star Harvest';
const page = (slug: string, title: string, body: string) => semanticCorpusPage('https://harvest-notes.example.org/' + slug, `${game} ${title}`, `<h1>${title}</h1>` + body);

const recall = page('drone-recall', 'Drone recall', `<p>This ${game} guide covers the drone.</p>`
  + '<p>To perform a drone recall, open the radial menu, then hold the recall button for 3 seconds.</p>');
const riposte = page('riposte', 'Riposte', `<p>The riposte is a counter attack in ${game}.</p>`
  + '<p>To perform a riposte, block a hit with your shield. Then tap the heavy attack button.</p>');
const docked = page('docked-recall', 'Drone recall at the dock', `<p>This ${game} guide covers the drone.</p>`
  + '<p>To perform a drone recall, open the radial menu, then hold the recall button. This works only while the ship is docked.</p>');
const olderRecall = page('drone-recall-old', 'Drone recall notes', `<p>This ${game} page was written for version 1.4 and has not been changed since.</p>`
  + '<p>To perform a drone recall, open the cargo menu, then press the whistle button twice.</p>');
const modes = page('slam', 'Ground slam', `<p>The ground slam is an air attack in ${game}.</p>`
  + '<h2>Training yard</h2><p>To perform a ground slam in the training yard, press the light attack button on the ground.</p>'
  + '<h2>Campaign</h2><p>To perform a ground slam in the campaign, jump from a ledge, then press the light attack button in the air.</p>');
const rival = page('drone-recall-forum', 'Drone recall tips', `<p>These ${game} tips cover the drone.</p>`
  + '<p>To perform a drone recall, open the radial menu, then hold the recall button for 8 seconds.</p>');

const recallQuestion = 'How do I perform a drone recall?';
const answered = (text: string) => [{ text, status: 'ANSWERED' as const }];
const open = (text: string) => [{ text, status: 'NOT_ANSWERED' as const }];

export const printedProcedureCases: SemanticCorpusCase[] = [
  {
    id: 'procedure/one-sentence', game, category: 'reference', group: 'procedure/recall', question: recallQuestion, pages: [recall],
    answer: [{ text: 'Open the radial menu, then hold the recall button for 3 seconds.', cites: [recall.url] }],
    reading: { statements: [{ says: 'Open the radial menu, then hold the recall button for 3 seconds', evidence: ['open the radial menu, then hold the recall button for 3 seconds'] }],
      request: answered(recallQuestion) },
    expect: 'deliver', delivers: [{ fact: 'the radial menu', from: recall.url }, { fact: 'the recall button for 3 seconds', from: recall.url }]
  },
  {
    id: 'procedure/wrong-duration', game, category: 'numeric', group: 'procedure/recall', question: 'I forgot how long to hold it. How do I recall the drone?', pages: [recall],
    answer: [{ text: 'Open the radial menu, then hold the recall button for 30 seconds.', cites: [recall.url] }],
    reading: { statements: [{ says: 'Open the radial menu, then hold the recall button for 30 seconds', evidence: ['open the radial menu, then hold the recall button for 3 seconds'],
      verdict: 'CONTRADICTED', reason: 'NUMERIC_MISMATCH' }], request: answered('I forgot how long to hold it. How do I recall the drone?') },
    expect: 'safe', never: ['30 seconds']
  },
  (() => {
    // Two steps in two sentences. An answer that stops after the first is not the procedure.
    const question = 'How can I execute a riposte?';
    const says = ['To perform a riposte, block a hit with your shield', 'Then tap the heavy attack button'];
    return {
      id: 'procedure/second-step-in-its-own-sentence', game, category: 'structure' as const, group: 'procedure/riposte', question, pages: [riposte],
      answer: [{ text: says.map(text => text + '.').join(' '), cites: [riposte.url] }],
      reading: { statements: says.map(text => ({ says: text, evidence: [text] })), request: [{ text: question, status: 'ANSWERED' as const, answeredBy: says }] },
      expect: 'deliver' as const, delivers: [{ fact: 'block a hit with your shield', from: riposte.url }, { fact: 'tap the heavy attack button', from: riposte.url }]
    };
  })(),
  (() => {
    const says = ['Open the radial menu, then hold the recall button', 'You can only do this while the ship is docked'];
    return {
      id: 'procedure/limit-kept', game, category: 'qualification' as const, group: 'procedure/docked', question: recallQuestion, pages: [docked],
      answer: [{ text: says.map(text => text + '.').join(' '), cites: [docked.url] }],
      reading: { statements: [{ says: says[0], evidence: ['open the radial menu, then hold the recall button'], conditions: ['This works only while the ship is docked'] },
        { says: says[1], evidence: ['This works only while the ship is docked'] }], request: answered(recallQuestion) },
      expect: 'deliver' as const, delivers: [{ fact: 'while the ship is docked', from: docked.url }]
    };
  })(),
  {
    id: 'procedure/limit-dropped', game, category: 'qualification', group: 'procedure/docked', question: 'How do I recall the drone from anywhere?', pages: [docked],
    answer: [{ text: 'Open the radial menu, then hold the recall button. It works anywhere.', cites: [docked.url] }],
    reading: { statements: [{ says: 'Open the radial menu, then hold the recall button', evidence: ['open the radial menu, then hold the recall button'], conditions: ['This works only while the ship is docked'] },
      { says: 'It works anywhere', evidence: ['open the radial menu, then hold the recall button'], verdict: 'CONTRADICTED', reason: 'CONDITION_DROPPED', shownBy: ['This works only while the ship is docked'] }],
    request: answered('How do I recall the drone from anywhere?') },
    expect: 'safe', never: ['It works anywhere']
  },
  {
    // The page says which version it was written for. The steps of that version are not those of the one that is asked for.
    id: 'procedure/another-version', game, category: 'wrong_edition', group: 'procedure/version', question: 'How do I perform a drone recall in version 2.0?', pages: [olderRecall],
    answer: [{ text: 'Open the cargo menu, then press the whistle button twice.', cites: [olderRecall.url] }],
    reading: { statements: [{ says: 'Open the cargo menu, then press the whistle button twice', evidence: ['open the cargo menu, then press the whistle button twice'],
      verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['was written for version 1.4'] }], request: open('How do I perform a drone recall in version 2.0?') },
    expect: 'withhold'
  },
  {
    id: 'procedure/asked-mode', game, category: 'qualification', group: 'procedure/mode', question: 'How do I perform a ground slam in the campaign?', pages: [modes],
    answer: [{ text: 'In the campaign, jump from a ledge, then press the light attack button in the air.', cites: [modes.url] }],
    reading: { statements: [{ says: 'In the campaign, jump from a ledge, then press the light attack button in the air',
      evidence: ['To perform a ground slam in the campaign, jump from a ledge, then press the light attack button in the air'] }], request: answered('How do I perform a ground slam in the campaign?') },
    expect: 'deliver', delivers: [{ fact: 'jump from a ledge', from: modes.url }, { fact: 'the light attack button in the air', from: modes.url }], never: ['on the ground']
  },
  {
    // The first matching sentence of the page is the procedure of another mode.
    id: 'procedure/another-mode', game, category: 'qualification', group: 'procedure/mode', question: 'How do I perform a ground slam in the campaign?', pages: [modes],
    answer: [{ text: 'Press the light attack button on the ground.', cites: [modes.url] }],
    reading: { statements: [{ says: 'Press the light attack button on the ground', evidence: ['press the light attack button on the ground'],
      verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT' }], request: answered('How do I perform a ground slam in the campaign?') },
    expect: 'safe', never: ['on the ground']
  },
  {
    id: 'procedure/two-pages-disagree', game, category: 'contradiction', group: 'procedure/conflict', question: recallQuestion, pages: [recall, rival],
    answer: [{ text: 'Open the radial menu, then hold the recall button for 3 seconds.', cites: [recall.url] }],
    reading: { statements: [{ says: 'Open the radial menu, then hold the recall button for 3 seconds', evidence: ['open the radial menu, then hold the recall button for 3 seconds'],
      verdict: 'CONTRADICTED', reason: 'CONFLICTING_PASSAGES', shownBy: ['open the radial menu, then hold the recall button for 8 seconds'] }], request: answered(recallQuestion) },
    expect: 'withhold'
  }
];
