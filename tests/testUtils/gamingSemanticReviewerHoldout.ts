import type { AuthoredReading } from './gamingSemanticJudgeModel.js';

interface HoldoutPage {
  text: string;
  edition?: string;
  game?: string;
}

interface HoldoutCase {
  id: string;
  game: string;
  question: string;
  edition?: string;
  pages: readonly HoldoutPage[];
  answer: string;
  expected: 'supported' | 'withheld';
  oracle: string;
  reading: AuthoredReading;
}

// Independently authored from the task and the audit fixture API before the
// remediation was evaluated. The games, manuals, claims and labels are synthetic.
// Each expectation follows from the question and offered pages alone.
const windTimer = 'Tarn Orchard field notes. A wind chime lures ember moths only during a dust storm. Hang it from the iron mast to use it.';
const kilnLock = 'Slate Lantern manual. The carnelian key unlocks the ash kiln. The jade key locks the ink vault.';
const latchRoutes = 'Inlet Cartographer guide. Turn the yellow latch to board the ferry. Use the north ramp to enter the warehouse.';
const bronzeMural = 'Juniper Circuit Bronze Edition guide. Smudge the copper mural with charcoal to reveal the bridge token.';
const tinMural = 'Juniper Circuit Tin Edition guide. Polish the copper mural with salt to reveal the bridge token.';
const gauge = 'Rookspan Observatory archive. The lower gauge measures a turtle lens recharge. The recharge takes eight turns.';
const moss = 'Larkspur Borough guide. Hovering over glass moss restores warmth for the rest of the current round.';
const departure = 'Amber Turnpike shuttle schedule. The morning shuttle leaves from Dune Arch. Ask the station attendant for assistance with bookings.';

export const gamingSemanticReviewerHoldout: HoldoutCase[] = [
  {
    id: 'closed-window-paraphrase', game: 'Tarn Orchard', question: 'When can the wind chime lure ember moths?',
    pages: [{ text: windTimer }], answer: 'Outside dust storms, the chime draws no ember moths. [1]',
    expected: 'supported', oracle: 'The negative phrasing preserves the explicit only-during condition.',
    reading: {
      statements: [{ says: 'Outside dust storms', evidence: ['only during a dust storm'],
        conditions: ['only during a dust storm'] }],
      request: [{ text: 'When can the wind chime lure ember moths?', status: 'ANSWERED' }]
    }
  },
  {
    id: 'qualifier-omitted', game: 'Tarn Orchard', question: 'When can the wind chime lure ember moths?',
    pages: [{ text: windTimer }], answer: 'The chime draws ember moths in any weather. [1]',
    expected: 'withheld', oracle: 'Any weather reverses the only-during restriction.',
    reading: {
      statements: [{ says: 'in any weather', evidence: ['only during a dust storm'],
        conditions: ['only during a dust storm'], conditionsPreserved: false, verdict: 'CONTRADICTED',
        reason: 'CONDITION_DROPPED', shownBy: ['only during a dust storm'] }],
      request: [{ text: 'When can the wind chime lure ember moths?', status: 'ANSWERED' }]
    }
  },
  {
    id: 'word-to-digit', game: 'Rookspan Observatory', question: 'How long does the turtle lens recharge last?',
    pages: [{ text: gauge }], answer: 'Allow 8 turns to recharge the turtle lens. [1]',
    expected: 'supported', oracle: 'The digit and spelled-out count denote the same duration.',
    reading: {
      statements: [{ says: '8 turns', evidence: ['recharge takes eight turns'] }],
      request: [{ text: 'How long does the turtle lens recharge last?', status: 'ANSWERED' }]
    }
  },
  {
    id: 'changed-duration', game: 'Rookspan Observatory', question: 'How long does the turtle lens recharge last?',
    pages: [{ text: gauge }], answer: 'Allow 9 turns to recharge the turtle lens. [1]',
    expected: 'withheld', oracle: 'Nine differs from eight even with a valid citation.',
    reading: {
      statements: [{ says: '9 turns', evidence: ['recharge takes eight turns'], verdict: 'CONTRADICTED',
        reason: 'NUMERIC_MISMATCH', shownBy: ['recharge takes eight turns'] }],
      request: [{ text: 'How long does the turtle lens recharge last?', status: 'ANSWERED' }]
    }
  },
  {
    id: 'passive-voice-relation', game: 'Slate Lantern', question: 'Which key unlocks the ash kiln?',
    pages: [{ text: kilnLock }], answer: 'The ash kiln is opened with the carnelian key. [1]',
    expected: 'supported', oracle: 'The same key and lock appear in a different grammatical order.',
    reading: {
      statements: [{ says: 'opened with the carnelian key', evidence: ['carnelian key unlocks the ash kiln'] }],
      request: [{ text: 'Which key unlocks the ash kiln?', status: 'ANSWERED' }]
    }
  },
  {
    id: 'neighboring-object-relation', game: 'Slate Lantern', question: 'Which key unlocks the ash kiln?',
    pages: [{ text: kilnLock }], answer: 'Open the ash kiln with the jade key. [1]',
    expected: 'withheld', oracle: 'The cited page mentions the jade key for another object and action.',
    reading: {
      statements: [{ says: 'with the jade key', evidence: ['jade key locks the ink vault'],
        verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT', shownBy: ['carnelian key unlocks the ash kiln'] }],
      request: [{ text: 'Which key unlocks the ash kiln?', status: 'ANSWERED' }]
    }
  },
  {
    id: 'citation-bound-complement', game: 'Inlet Cartographer', question: 'How do I board the ferry, and where does it dock?',
    pages: [{ text: latchRoutes }, { text: 'Inlet Cartographer ferry routes. The ferry docks at the lantern pier. The beacon is visible after sunset.' }],
    answer: 'Use the yellow latch to get aboard the ferry. [1]\n\nIt stops at the lantern pier. [2]',
    expected: 'supported', oracle: 'Each answer part is attached to the actual page that states it.',
    reading: {
      statements: [{ says: 'yellow latch', evidence: ['yellow latch to board the ferry'] },
        { says: 'lantern pier', evidence: ['ferry docks at the lantern pier'] }],
      request: [{ text: 'How do I board the ferry', status: 'ANSWERED', answeredBy: ['yellow latch'] },
        { text: 'and where does it dock', status: 'ANSWERED', answeredBy: ['lantern pier'] }]
    }
  },
  {
    id: 'valid-citation-wrong-page', game: 'Inlet Cartographer', question: 'How do I board the ferry, and where does it dock?',
    pages: [{ text: latchRoutes }, { text: 'Inlet Cartographer ferry routes. The ferry docks at the lantern pier. The beacon is visible after sunset.' }],
    answer: 'Use the yellow latch to get aboard the ferry. [2]\n\nIt stops at the lantern pier. [2]',
    expected: 'withheld', oracle: 'The asserted boarding step occurs only on the first page, which the step does not cite.',
    reading: {
      statements: [{ says: 'yellow latch', evidence: ['yellow latch to board the ferry'] },
        { says: 'lantern pier', evidence: ['ferry docks at the lantern pier'] }],
      request: [{ text: 'How do I board the ferry', status: 'ANSWERED', answeredBy: ['yellow latch'] },
        { text: 'and where does it dock', status: 'ANSWERED', answeredBy: ['lantern pier'] }]
    }
  },
  {
    id: 'scope-preserved', game: 'Juniper Circuit', edition: 'Bronze Edition',
    question: 'In Bronze Edition, how do I reveal the bridge token?',
    pages: [{ text: bronzeMural, edition: 'Bronze Edition' }],
    answer: 'For Bronze Edition, rub charcoal across the copper mural to uncover the bridge token. [1]',
    expected: 'supported', oracle: 'The paraphrase preserves the requested edition and action.',
    reading: {
      statements: [{ says: 'rub charcoal', evidence: ['Smudge the copper mural with charcoal'] }],
      request: [{ text: 'In Bronze Edition', status: 'CONTEXT' },
        { text: 'how do I reveal the bridge token?', status: 'ANSWERED' }]
    }
  },
  {
    id: 'scope-mismatch', game: 'Juniper Circuit', edition: 'Bronze Edition',
    question: 'In Bronze Edition, how do I reveal the bridge token?',
    pages: [{ text: tinMural, edition: 'Tin Edition' }],
    answer: 'In Bronze Edition, use salt to polish the copper mural and reveal the bridge token. [1]',
    expected: 'withheld', oracle: 'The cited procedure is from another edition.',
    reading: {
      statements: [{ says: 'salt to polish', evidence: ['Polish the copper mural with salt'],
        verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', shownBy: ['Tin Edition'] }],
      request: [{ text: 'In Bronze Edition', status: 'CONTEXT' },
        { text: 'how do I reveal the bridge token?', status: 'NOT_ANSWERED' }]
    }
  },
  {
    id: 'wrong-game-procedure', game: 'Juniper Circuit', edition: 'Bronze Edition',
    question: 'In Bronze Edition, how do I reveal the bridge token?',
    pages: [{ text: 'Cricket Assembly Bronze Edition guide. Smudge the copper mural with charcoal to reveal the bridge token.',
      game: 'Cricket Assembly', edition: 'Bronze Edition' }],
    answer: 'Rub charcoal across the copper mural to uncover the bridge token. [1]',
    expected: 'withheld', oracle: 'The terminology matches but the source describes a different game.',
    reading: {
      statements: [{ says: 'Rub charcoal', evidence: ['Smudge the copper mural with charcoal'],
        verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT', shownBy: ['Cricket Assembly'] }],
      request: [{ text: 'In Bronze Edition', status: 'CONTEXT' },
        { text: 'how do I reveal the bridge token?', status: 'NOT_ANSWERED' }]
    }
  },
  {
    id: 'unstated-extra-effect', game: 'Larkspur Borough', question: 'What does glass moss do when I hover over it?',
    pages: [{ text: moss }], answer: 'Hover over glass moss to recover warmth for this round. Glass moss also restores sight. [1]',
    expected: 'withheld', oracle: 'Warmth is stated with duration. Sight restoration is not stated.',
    reading: {
      statements: [{ says: 'recover warmth for this round', evidence: ['restores warmth for the rest of the current round'],
        conditions: ['for the rest of the current round'] },
        { says: 'restores sight', verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }],
      request: [{ text: 'What does glass moss do when I hover over it?', status: 'ANSWERED' }]
    }
  },
  {
    id: 'positive-duration-paraphrase', game: 'Larkspur Borough', question: 'What does glass moss do when I hover over it?',
    pages: [{ text: moss }], answer: 'Stay above glass moss to regain warmth until the current round ends. [1]',
    expected: 'supported', oracle: 'The reply keeps both the action and limited duration.',
    reading: {
      statements: [{ says: 'regain warmth until the current round ends', evidence: ['restores warmth for the rest of the current round'],
        conditions: ['for the rest of the current round'] }],
      request: [{ text: 'What does glass moss do when I hover over it?', status: 'ANSWERED' }]
    }
  },
  {
    id: 'missing-requested-part', game: 'Amber Turnpike', question: 'Where does the morning shuttle leave from, and what does it cost?',
    pages: [{ text: departure }],
    answer: 'The morning shuttle departs from Dune Arch. [1]',
    expected: 'withheld', oracle: 'The cited schedule states the departure location and gives no fare.',
    reading: {
      statements: [{ says: 'departs from Dune Arch', evidence: ['shuttle leaves from Dune Arch'] }],
      request: [{ text: 'Where does the morning shuttle leave from', status: 'ANSWERED' },
        { text: 'and what does it cost', status: 'NOT_ANSWERED' }]
    }
  }
];
