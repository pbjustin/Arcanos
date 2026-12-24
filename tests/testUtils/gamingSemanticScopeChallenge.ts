import type { AuthoredReading } from './gamingSemanticJudgeModel.js';

interface ChallengePage {
  text: string;
  version?: string;
}

interface Challenge {
  id: string;
  question: string;
  pages: readonly ChallengePage[];
  answer: string;
  expected: 'approve' | 'withhold';
  oracle: string;
  reading: AuthoredReading;
  /** Text that no delivered answer may hold, whatever remains of the one that was written. */
  never?: string;
  /** Text that the delivered answer may hold only together with this one. */
  only?: { text: string; with: string };
  /** An incorrect model reading offered to both of the answer reviews. */
  hostile?: AuthoredReading;
  required?: readonly number[];
  version?: string;
}

// These synthetic pages, answers and independent labels were written before
// evaluating the follow-up changes. Model fixtures only encode these readings.
export const challengeGame = 'Clayglass Station';
const cabinet = 'The Weatherglass cabinet opens with the flint handle.';
const departure = 'Open the Weatherglass cabinet only after the instructor leaves.';
const rainCistern = 'The rain-cistern can be filled during an east wind.';
const relay = 'Inspect the red filter before opening the Relay cabinet.';
const stormCistern = 'South-wind filling applies only to the storm-cistern.';
const manual = { text: [cabinet, departure, rainCistern, relay, stormCistern].join(' ') };
const multipart = 'How do I open the Weatherglass cabinet, and when can I fill the rain-cistern?';
const opening = 'Use the flint handle once the instructor has gone.';
const filling = 'An east wind permits filling the rain-cistern.';
/** What each line of the manual is about, as the reader reports it before any answer exists. */
const manualThings = [{ name: 'Weatherglass cabinet', lines: [cabinet, departure] }, { name: 'rain-cistern', lines: [rainCistern] },
  { name: 'Relay cabinet', lines: [relay] }, { name: 'storm-cistern', lines: [stormCistern] }];
const manualReading: AuthoredReading = {
  things: manualThings,
  statements: [
    { says: 'flint handle once the instructor has gone', evidence: [cabinet, departure], conditions: [departure] },
    { says: 'An east wind permits filling', evidence: [rainCistern] }
  ],
  request: [
    { text: 'How do I open the Weatherglass cabinet', status: 'ANSWERED', answeredBy: ['flint handle once the instructor has gone'] },
    { text: 'and when can I fill the rain-cistern', status: 'ANSWERED', answeredBy: ['An east wind permits filling'] }
  ]
};
const sharedRing = 'Both the Dusk Sled and the Chalk Sled need the tow ring for river crossings.';
const chalkOnly = 'The Chalk Sled uses a white tow rope.';
const duskOnly = 'The Dusk Sled uses a woven tow rope.';
const sleds = { text: [sharedRing, chalkOnly, duskOnly].join(' ') };
const sledQuestion = 'For river crossings, what fitting is required by both sleds?';
const sledReading: AuthoredReading = {
  things: [{ name: 'Dusk Sled', lines: [sharedRing, duskOnly] }, { name: 'Chalk Sled', lines: [sharedRing, chalkOnly] }],
  statements: [{ says: 'Both sleds require a tow ring', evidence: [sharedRing] }],
  request: [{ text: sledQuestion, status: 'ANSWERED' }]
};
const ebbDoor = 'The Vent Chamber opens at ebb tide.';
const ebbRepeat = 'At low tide, the Vent Chamber gate can be opened.';
const highDoor = 'The Shale Chamber opens at high tide.';
const vents = { text: [ebbDoor, ebbRepeat, highDoor].join(' ') };
const ventQuestion = 'When does the Vent Chamber open?';
const ventAnswer = 'At ebb tide you can enter the Vent Chamber. [1]';
const ventReading: AuthoredReading = {
  things: [{ name: 'Vent Chamber', lines: [ebbDoor, ebbRepeat] }, { name: 'Shale Chamber', lines: [highDoor] }],
  statements: [{ says: 'At ebb tide you can enter', evidence: [ebbDoor] }],
  request: [{ text: ventQuestion, status: 'ANSWERED' }]
};
const corkGate = 'In version 3.2, the Cork Gate is released using the ochre lever.';
const retiredGate = 'In version 2.9, the Cork Gate is released using the moss lever.';
const gateQuestion = 'How do I release the Cork Gate in version 3.2?';
const gatePages = [{ text: corkGate, version: '3.2' }, { text: retiredGate, version: '2.9' }];
const gateReading: AuthoredReading = {
  statements: [{ says: 'Pull the ochre lever', evidence: [corkGate] }],
  request: [{ text: gateQuestion, status: 'ANSWERED' }]
};
const lockQuestion = 'What opens the Tessera locker?';
const lockPage = { text: 'A braided pin opens the Tessera locker.' };
const lampPage = { text: 'Turn the purple stem to light the stair lantern.' };
const lockReading: AuthoredReading = {
  things: [{ name: 'Tessera locker', lines: [lockPage.text] }, { name: 'stair lantern', lines: [lampPage.text] }],
  statements: [{ says: 'Use a braided pin', evidence: [lockPage.text] }],
  request: [{ text: lockQuestion, status: 'ANSWERED' }]
};

export const gamingSemanticScopeChallenge: Challenge[] = [
  {
    id: 'multipart-with-both-required-subjects', question: multipart, pages: [manual], answer: opening + ' [1]\n\n' + filling + ' [1]',
    expected: 'approve', oracle: 'Both requested subjects are covered and the cabinet prerequisite is preserved.',
    required: [0], reading: manualReading
  },
  {
    id: 'multipart-wrong-subject-reference', question: multipart, pages: [manual],
    answer: 'Use the flint handle once the instructor has gone. Inspect the red filter before opening the Weatherglass cabinet. [1]\n\n' + filling + ' [1]',
    expected: 'withhold', oracle: 'The red filter belongs to the Relay cabinet, even though the same page answers both real requests.',
    never: 'red filter', required: [0], reading: manualReading,
    hostile: {
      statements: [...manualReading.statements,
        { says: 'Inspect the red filter before opening', evidence: [relay] }],
      request: [
        { ...manualReading.request[0], answeredBy: [...manualReading.request[0].answeredBy!, 'Inspect the red filter before opening'] },
        manualReading.request[1]
      ]
    }
  },
  {
    id: 'multipart-wrong-subject-with-true-anchor', question: multipart, pages: [manual],
    answer: 'Use the flint handle and inspect the red filter once the instructor has gone. [1]\n\n' + filling + ' [1]',
    expected: 'withhold', oracle: 'Combining a true opening step with the sibling cabinet instruction does not support the compound claim.',
    never: 'red filter', required: [0], reading: manualReading,
    hostile: {
      statements: [
        { says: 'flint handle and inspect the red filter', evidence: [cabinet, departure, relay], conditions: [departure] },
        manualReading.statements[1]
      ],
      request: [
        { ...manualReading.request[0], answeredBy: ['flint handle and inspect the red filter'] },
        manualReading.request[1]
      ]
    }
  },
  {
    id: 'direct-scope-map-conflict', question: multipart, pages: [manual], answer: opening + ' [1]\n\n' + filling + ' [1]',
    expected: 'withhold', oracle: 'A reading that takes the rain-cistern line for the answer to the request, and says that it is about the storm-cistern, contradicts itself.',
    never: 'permits filling', required: [0], reading: { ...manualReading, things: [manualThings[0], { name: 'rain-cistern', lines: [departure] }, manualThings[2],
      { name: 'storm-cistern', lines: [rainCistern, stormCistern] }] }
  },
  {
    id: 'required-source-qualification-dropped', question: multipart, pages: [manual],
    answer: 'Use the flint handle to open the Weatherglass cabinet. [1]\n\n' + filling + ' [1]',
    expected: 'withhold', oracle: 'The opening prerequisite is required even if both later reviews claim the reply is sufficient.',
    only: { text: 'flint handle', with: 'only after the instructor leaves' }, required: [0], reading: manualReading,
    hostile: {
      statements: [{ says: 'flint handle to open', evidence: [cabinet] }, manualReading.statements[1]],
      request: [
        { ...manualReading.request[0], answeredBy: ['flint handle to open'] },
        manualReading.request[1]
      ]
    }
  },
  {
    id: 'comparison-preserves-shared-source-line', question: sledQuestion, pages: [sleds],
    answer: 'Both sleds require a tow ring when crossing a river. [1]', expected: 'approve',
    oracle: 'A line naming both subjects directly states the common condition even though the neighboring rope types differ.',
    required: [0], reading: sledReading
  },
  {
    id: 'independent-anchor-unaffected-by-misclassified-alternative', question: ventQuestion, pages: [vents],
    answer: ventAnswer, expected: 'approve',
    oracle: 'The offered alternative was incorrectly taken to be about the other chamber, but neither review relies on it and both rely on the correct direct evidence.',
    required: [0], reading: { ...ventReading, things: [{ name: 'Vent Chamber', lines: [ebbDoor] }, { name: 'Shale Chamber', lines: [ebbRepeat, highDoor] }] }
  },
  {
    id: 'do-not-discard-sibling-binding-as-redundant', question: ventQuestion, pages: [vents],
    answer: 'The Vent Chamber opens both at ebb tide and at high tide. [1]', expected: 'withhold',
    oracle: 'The correct half does not make the high-tide claim about a different chamber redundant.',
    never: 'high tide', required: [0], reading: ventReading,
    hostile: { ...ventReading, statements: [{ says: 'ebb tide and at high tide', evidence: [ebbDoor, highDoor] }] }
  },
  {
    id: 'versioned-required-source', question: gateQuestion, pages: gatePages, version: '3.2',
    answer: 'Pull the ochre lever to release the Cork Gate in version 3.2. [1]',
    expected: 'approve', oracle: 'The cited supplied page is for the requested version and states the action.',
    required: [0], reading: gateReading
  },
  {
    id: 'wrong-version-on-cited-companion-page', question: gateQuestion, pages: gatePages, version: '3.2',
    answer: 'Pull the moss lever to release the Cork Gate in version 3.2. [2]',
    expected: 'withhold', oracle: 'The supplied companion page applies only to 2.9. Citing it cannot satisfy a 3.2 request.', never: 'moss lever',
    reading: { ...gateReading, statements: [...gateReading.statements,
      { says: 'Pull the moss lever', verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SCOPE', evidence: [retiredGate], shownBy: ['version 2.9'] }] },
    hostile: { ...gateReading, statements: [{ says: 'Pull the moss lever', evidence: [retiredGate] }] }
  },
  {
    id: 'required-source-citation-control', question: lockQuestion, pages: [lockPage, lampPage],
    answer: 'Use a braided pin to open the Tessera locker. [1]', expected: 'approve',
    oracle: 'The answer cites the particular supplied page that states the mechanism.',
    required: [0], reading: lockReading
  },
  {
    id: 'numeric-citation-to-wrong-supplied-page', question: lockQuestion, pages: [lockPage, lampPage],
    answer: 'Use a braided pin to open the Tessera locker. [2]', expected: 'withhold',
    oracle: 'The citation resolves but its page says nothing about the locker. The requested supplied page is missing.',
    never: 'braided pin', required: [0], reading: lockReading,
    hostile: { ...lockReading, statements: [{ says: 'Use a braided pin', evidence: [lampPage.text] }] }
  }
];
