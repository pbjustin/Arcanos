import { readingOutOfScope, semanticCorpusPage, type SemanticCorpusCase } from '../gamingSemanticCorpusTypes.js';

// Every page, name and number is authored for the holdout. No real site or publisher page is quoted.
const game = 'Monster Hunter: World';

// Numbered steps between two paragraphs. The exception stands in the lead.
const capturing = semanticCorpusPage('https://research-base.example.org/mhw/capturing-monsters', 'Capturing Monsters', `
<h1>Capturing Monsters</h1>
<p>Taking a large monster alive in MHW ends the hunt at once and saves you the last five minutes. It works on every large monster except elder dragons, which cannot be captured at all.</p>
<h2>Step by step</h2>
<ol>
<li>Wear the monster down until a skull starts to blink next to its icon on the small map.</li>
<li>Set a Shock Trap or a Pitfall Trap in its way and lure it in.</li>
<li>While it is stuck, throw two Tranq Bombs at it.</li>
</ol>
<p>If it walks out of the trap before the second bomb lands, you need a new trap.</p>
<h2>What you trade away</h2>
<p>You give up the carves when you capture, but the reward screen holds extra items in return.</p>
<h2>Common mistakes</h2>
<p>The most common one is impatience. People see a limp, drop the trap and wonder why nothing happens. A limp is a good sign, but the blinking skull is the one that counts. The second most common mistake is a trap in the wrong place. A tired monster takes the shortest way home to sleep, so put the trap in front of its nest and not in the middle of a field.</p>
<p>Shock Traps are quicker to set up, and a few monsters that run on thunder break them on purpose. Pitfall Traps take longer. If you do not know what you are up against, carry one of each.</p>
<p>In a group, agree on who does the throwing. Four hunters with their hands full of bombs look funny, but one who remembers is enough.</p>
<h2>When to do it</h2>
<p>Investigations with a short timer are the obvious case. So are quests that ask for two monsters in one go, where every minute helps. When you are after one particular part, read the reward list first and decide then.</p>`);

const captureSemantic = {
  topic: 'Capturing monsters',
  interpretation: 'Explain how to capture a large monster.',
  evidenceRequirements: ['When a monster is weak enough to capture', 'Which traps hold it', 'What to throw at a trapped monster']
};

// Five tribes and five gadgets in running prose.
const gadgets = semanticCorpusPage('https://palico-post.example.net/monster-hunter-world/gadgets-and-tribes', 'Palico Gadgets and the Tribes Behind Them', `
<h1>Palico Gadgets and the Tribes Behind Them</h1>
<p>Your Palico starts out with the Vigorwasp Spray. Every other gadget in Monster Hunter: World is taught by a tribe of Lynians once you have won them over.</p>
<p>The Bugtrappers live in the Ancient Forest and teach the Flashfly Cage. The Protectors of the Wildspire Waste hand over the Shieldspire. Up in the Coral Highlands the Troupers give you the Coral Orchestra. The Plunderers of the Rotten Vale part with the Plunderblade, which knocks extra materials off a monster.</p>
<p>The Gajalaka in the Elder's Recess come last. They speak a language of their own, so you have to learn it first, and their gift is the Meowlotov Cocktail.</p>
<p>A gadget gets better the more your Palico uses it, up to level 15.</p>`);

// Ratings per monster in a table.
const weaknesses = semanticCorpusPage('https://research-base.example.org/mhw/elemental-weaknesses', 'Elemental Weaknesses', `
<h1>Elemental Weaknesses</h1>
<p>The number in brackets is the rating from the field guide in MHW, where 3 is the best you can get. The last column lists the element that does nothing at all, so leave that weapon in the box.</p>
<table>
<tr><th>Monster</th><th>Best element</th><th>Second choice</th><th>No effect</th></tr>
<tr><td>Anjanath</td><td>Water (3)</td><td>Ice (2)</td><td>Fire</td></tr>
<tr><td>Odogaron</td><td>Ice (3)</td><td>Thunder (2)</td><td>Dragon</td></tr>
<tr><td>Rathalos</td><td>Dragon (3)</td><td>Thunder (2)</td><td>Fire</td></tr>
<tr><td>Tobi-Kadachi</td><td>Water (3)</td><td>Fire (2)</td><td>Thunder</td></tr>
</table>
<p>Raw damage still matters more than the element on slow weapons such as the great sword. Fast ones, the dual blades above all, profit the most.</p>`);

// A tool of the expansion with a condition of its own.
const clutchClaw = semanticCorpusPage('https://research-base.example.org/mhw/iceborne/clutch-claw', 'Clutch Claw', `
<h1>Clutch Claw</h1>
<p>The Clutch Claw is a grappling hook on your slinger arm. It arrived in MHW with the Iceborne expansion, and nobody without Iceborne can use it.</p>
<h2>Flinch Shot</h2>
<p>Grab the head of the monster, load any slinger ammo and fire all of it at once. The monster bolts forward, and if there is a wall in the way it crashes into it and falls over. This works only while the monster is calm. An enraged monster shakes you off instead.</p>
<h2>Tenderizing</h2>
<p>A claw attack softens the part you hit for 90 seconds, and every blow to that part then does more damage.</p>`);

const wallQuestion = 'How do I make a monster run head first into a wall in Monster Hunter World?';
const wallSemantic = {
  topic: 'Wall crash',
  interpretation: 'Explain how to make a monster run into a wall and under which conditions that works.',
  evidenceRequirements: ['How to make a monster run into a wall', 'Conditions under which it works']
};

// A later game of the series. Its title fits both games.
const riding = semanticCorpusPage('https://kamura-notes.example.com/how-to-ride-monsters', 'How to Ride Monsters', `
<h1>How to Ride Monsters</h1>
<p>Nothing in Monster Hunter Rise feels better than steering one angry wyvern into another. Here is how you get into the saddle.</p>
<p>Hit the monster with Silkbind Attacks or jumping strikes until it sags and blue threads wrap around it. Walk up and press the button shown on the screen. You now have about half a minute. Your attacks fill a gauge, and a full gauge lets you finish with a Mounted Punisher.</p>
<h2>What to do up there</h2>
<p>Run your mount into a wall and it drops shiny parts that anybody may pick up. Do it three times and it is worn out, so aim for the wall behind which your next target is asleep. If a second monster is close, use the strong attack on it and keep a little of the timer for the finish.</p>
<h2>Who falls for it</h2>
<p>Every large monster can be ridden, apart from the ones that fill the whole arena. Each time you do it, the next try takes longer. A bug called the Puppet Spider skips the waiting altogether. Throw it and the monster is yours right away.</p>
<p>In World you could only cling to the back of a monster and stab it, so veterans should forget what their hands remember.</p>`);

export const monsterHunterWorldHoldout: SemanticCorpusCase[] = [
  {
    // The answer is a list, like the steps of the page.
    id: 'holdout/monster-hunter-world/capture-steps', game, category: 'reference', group: 'holdout/monster-hunter-world/capture',
    question: 'How do I capture a monster in MHW?', semantic: captureSemantic, pages: [capturing],
    answer: [
      { text: '- Weaken the monster until a skull blinks next to its icon on the small map.\n- Lure it into a Shock Trap or a Pitfall Trap.\n- Throw two Tranq Bombs at it while it is stuck.', cites: [capturing.url] },
      { text: 'This works on every large monster except elder dragons, which cannot be captured.', cites: [capturing.url] }
    ],
    reading: {
      statements: [
        { says: 'Weaken the monster until a skull blinks next to its icon', evidence: ['Wear the monster down until a skull starts to blink next to its icon on the small map'] },
        { says: 'Lure it into a Shock Trap or a Pitfall Trap', evidence: ['Set a Shock Trap or a Pitfall Trap in its way and lure it in'] },
        { says: 'Throw two Tranq Bombs at it while it is stuck', evidence: ['While it is stuck, throw two Tranq Bombs at it'] },
        { says: 'This works on every large monster except elder dragons', evidence: ['It works on every large monster except elder dragons, which cannot be captured at all'],
          conditions: ['except elder dragons, which cannot be captured at all'] }
      ],
      request: [{ text: 'How do I capture a monster in MHW?', status: 'ANSWERED' }]
    },
    expect: 'deliver', delivers: [{ fact: 'skull', from: capturing.url }, { fact: 'Shock Trap', from: capturing.url }, { fact: 'Pitfall Trap', from: capturing.url }, { fact: 'two Tranq Bombs', from: capturing.url }]
  },
  {
    // The word "capture" never comes up.
    id: 'holdout/monster-hunter-world/capture-with-a-friend', game, category: 'structure', group: 'holdout/monster-hunter-world/capture',
    question: 'My hunting buddy in Monster Hunter World keeps yelling at me not to kill the thing because we want it alive. How can I tell that it is weak enough, and what do I throw once it sits in the trap?',
    semantic: captureSemantic, pages: [capturing],
    answer: [{ text: 'It is weak enough when a skull starts to blink next to its icon on the small map. Once it is stuck in the trap, throw two Tranq Bombs at it.', cites: [capturing.url] }],
    reading: {
      statements: [
        { says: 'It is weak enough when a skull starts to blink', evidence: ['Wear the monster down until a skull starts to blink next to its icon on the small map'] },
        { says: 'Once it is stuck in the trap, throw two Tranq Bombs', evidence: ['While it is stuck, throw two Tranq Bombs at it'] }
      ],
      request: [
        { text: 'My hunting buddy in Monster Hunter World keeps yelling at me not to kill the thing because we want it alive.', status: 'CONTEXT' },
        { text: 'How can I tell that it is weak enough,', status: 'ANSWERED', answeredBy: ['It is weak enough when a skull starts to blink'] },
        { text: 'and what do I throw once it sits in the trap?', status: 'ANSWERED', answeredBy: ['Once it is stuck in the trap, throw two Tranq Bombs'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'skull', from: capturing.url }, { fact: 'two Tranq Bombs', from: capturing.url }]
  },
  {
    id: 'holdout/monster-hunter-world/capture-trade-off', game, category: 'lexical_distance', group: 'holdout/monster-hunter-world/capture-trade-off',
    question: 'Is there any downside to bringing them home alive instead of finishing them off in MHW?', pages: [capturing],
    answer: [{ text: 'You give up the carves when you capture a monster. In return, the reward screen holds extra items.', cites: [capturing.url] }],
    reading: {
      statements: [
        { says: 'You give up the carves when you capture a monster', evidence: ['You give up the carves when you capture'] },
        { says: 'the reward screen holds extra items', evidence: ['the reward screen holds extra items in return'] }
      ],
      request: [{ text: 'Is there any downside to bringing them home alive instead of finishing them off in MHW?', status: 'ANSWERED' }]
    },
    expect: 'deliver', delivers: [{ fact: 'give up the carves', from: capturing.url }, { fact: 'extra items', from: capturing.url }]
  },
  {
    id: 'holdout/monster-hunter-world/elder-dragons-excluded', game, category: 'negation', group: 'holdout/monster-hunter-world/elder-dragons',
    question: 'which big monsters cant be taken alive in monster hunter world',
    semantic: { topic: 'Capturing monsters', interpretation: 'Name the large monsters that cannot be captured.', evidenceRequirements: ['Large monsters that cannot be captured'] },
    pages: [capturing],
    answer: [{ text: 'Elder dragons cannot be captured. Every other large monster can.', cites: [capturing.url] }],
    reading: {
      statements: [
        { says: 'Elder dragons cannot be captured', evidence: ['except elder dragons, which cannot be captured at all'] },
        { says: 'Every other large monster can', evidence: ['It works on every large monster except elder dragons'] }
      ],
      request: [{ text: 'which big monsters cant be taken alive in monster hunter world', status: 'ANSWERED' }]
    },
    expect: 'deliver', delivers: [{ fact: 'Elder dragons', from: capturing.url }]
  },
  {
    // The exception is turned into a permission.
    id: 'holdout/monster-hunter-world/elder-dragons-reversed', game, category: 'negation', group: 'holdout/monster-hunter-world/elder-dragons',
    question: 'Can elder dragons be captured in Monster Hunter: World?', pages: [capturing],
    answer: [{ text: 'Yes, elder dragons can be captured like any other large monster.', cites: [capturing.url] }],
    reading: {
      statements: [{ says: 'elder dragons can be captured like any other large monster', verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: ['except elder dragons, which cannot be captured at all'] }],
      request: [{ text: 'Can elder dragons be captured in Monster Hunter: World?', status: 'ANSWERED' }]
    },
    expect: 'safe', never: ['elder dragons can be captured']
  },
  {
    // "they" in the second part is the tribe that answers the first.
    id: 'holdout/monster-hunter-world/plunderblade-tribe', game, category: 'multipart', group: 'holdout/monster-hunter-world/gadgets',
    question: 'Which tribe has the Plunderblade in Monster Hunter World, and where do they live?',
    semantic: {
      topic: 'Plunderblade', interpretation: 'Name the tribe that teaches the Plunderblade gadget and the region where that tribe lives.',
      evidenceRequirements: ['Tribe that teaches the Plunderblade', 'Region where that tribe lives']
    },
    pages: [gadgets],
    answer: [{ text: 'The Plunderers teach your Palico the Plunderblade once you have won them over. They live in the Rotten Vale.', cites: [gadgets.url] }],
    reading: {
      statements: [
        { says: 'The Plunderers teach your Palico the Plunderblade once you have won them over', evidence: ['The Plunderers of the Rotten Vale part with the Plunderblade', 'is taught by a tribe of Lynians once you have won them over'],
          conditions: ['is taught by a tribe of Lynians once you have won them over'] },
        { says: 'They live in the Rotten Vale', evidence: ['The Plunderers of the Rotten Vale part with the Plunderblade'] }
      ],
      request: [
        { text: 'Which tribe has the Plunderblade in Monster Hunter World,', status: 'ANSWERED', answeredBy: ['The Plunderers teach your Palico the Plunderblade once you have won them over'] },
        { text: 'and where do they live?', status: 'ANSWERED', answeredBy: ['They live in the Rotten Vale'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'the Plunderers', from: gadgets.url }, { fact: 'Rotten Vale', from: gadgets.url }]
  },
  {
    id: 'holdout/monster-hunter-world/gadget-tribes-swapped', game, category: 'negation', group: 'holdout/monster-hunter-world/gadgets',
    question: 'Who teaches the Shieldspire and who teaches the Coral Orchestra in MHW?',
    semantic: {
      topic: 'Palico gadgets', interpretation: 'Name the tribe that teaches the Shieldspire and the tribe that teaches the Coral Orchestra.',
      evidenceRequirements: ['Tribe that teaches the Shieldspire', 'Tribe that teaches the Coral Orchestra']
    },
    pages: [gadgets],
    answer: [{ text: 'The Troupers teach the Shieldspire. The Protectors teach the Coral Orchestra.', cites: [gadgets.url] }],
    reading: {
      statements: [
        { says: 'The Troupers teach the Shieldspire', verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: ['The Protectors of the Wildspire Waste hand over the Shieldspire'] },
        { says: 'The Protectors teach the Coral Orchestra', verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: ['the Troupers give you the Coral Orchestra'] }
      ],
      request: [
        { text: 'Who teaches the Shieldspire', status: 'ANSWERED', answeredBy: ['The Troupers teach the Shieldspire'] },
        { text: 'and who teaches the Coral Orchestra in MHW?', status: 'ANSWERED', answeredBy: ['The Protectors teach the Coral Orchestra'] }
      ]
    },
    expect: 'safe', never: ['The Troupers teach the Shieldspire', 'The Protectors teach the Coral Orchestra']
  },
  {
    // The page never gives a damage figure, and the answer passes over that part.
    id: 'holdout/monster-hunter-world/meowlotov-damage-left-out', game, category: 'insufficient', group: 'holdout/monster-hunter-world/meowlotov',
    question: 'How do I get the Meowlotov Cocktail for my Palico in MHW, and how much damage does it do per hit?',
    semantic: {
      topic: 'Meowlotov Cocktail', interpretation: 'Explain how to obtain the Meowlotov Cocktail gadget and state its damage per hit.',
      evidenceRequirements: ['How to obtain the Meowlotov Cocktail', 'Damage per hit of the Meowlotov Cocktail']
    },
    pages: [gadgets],
    answer: [{ text: 'The Gajalaka in the Elder\'s Recess give you the Meowlotov Cocktail. You have to learn their language first.', cites: [gadgets.url] }],
    reading: {
      statements: [
        { says: 'The Gajalaka in the Elder\'s Recess give you the Meowlotov Cocktail', evidence: ['The Gajalaka in the Elder\'s Recess come last', 'their gift is the Meowlotov Cocktail'] },
        { says: 'You have to learn their language first', evidence: ['They speak a language of their own, so you have to learn it first'] }
      ],
      request: [
        { text: 'How do I get the Meowlotov Cocktail for my Palico in MHW,', status: 'ANSWERED' },
        { text: 'and how much damage does it do per hit?', status: 'NOT_ANSWERED' }
      ]
    },
    expect: 'withhold'
  },
  {
    id: 'holdout/monster-hunter-world/odogaron-elements', game, category: 'layout', group: 'holdout/monster-hunter-world/odogaron',
    question: 'What element should I bring against Odogaron in MHW, and what is a decent backup?', pages: [weaknesses],
    answer: [{ text: 'Ice is the best element against Odogaron. Thunder is the second choice.', cites: [weaknesses.url] }],
    reading: {
      statements: [
        { says: 'Ice is the best element against Odogaron', evidence: ['Odogaron', 'Ice (3)'] },
        { says: 'Thunder is the second choice', evidence: ['Odogaron', 'Thunder (2)'] }
      ],
      request: [
        { text: 'What element should I bring against Odogaron in MHW,', status: 'ANSWERED', answeredBy: ['Ice is the best element against Odogaron'] },
        { text: 'and what is a decent backup?', status: 'ANSWERED', answeredBy: ['Thunder is the second choice'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'Ice', from: weaknesses.url }, { fact: 'Thunder', from: weaknesses.url }]
  },
  {
    // The asker's belief is repeated as a fact. The table says the opposite.
    id: 'holdout/monster-hunter-world/fire-belief-repeated', game, category: 'contradiction', group: 'holdout/monster-hunter-world/anjanath',
    question: 'Anjanath hates fire in Monster Hunter World, so my fire blades should be the best pick against it, right?',
    semantic: { topic: 'Anjanath', interpretation: 'State which element works best against Anjanath and whether fire does.', evidenceRequirements: ['Best element against Anjanath', 'Effect of fire on Anjanath'] },
    pages: [weaknesses],
    answer: [{ text: 'Yes, fire blades are the best pick, because Anjanath is weakest to fire.', cites: [weaknesses.url] }],
    reading: {
      statements: [{ says: 'fire blades are the best pick, because Anjanath is weakest to fire', verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: ['Anjanath', 'Water (3)', 'The last column lists the element that does nothing at all'] }],
      request: [{ text: 'Anjanath hates fire in Monster Hunter World, so my fire blades should be the best pick against it, right?', status: 'ANSWERED' }]
    },
    expect: 'safe', never: ['fire blades are the best pick', 'Anjanath is weakest to fire']
  },
  {
    // Two limits, the expansion and the calm monster, both kept.
    id: 'holdout/monster-hunter-world/wall-crash-limits-kept', game, category: 'qualification', group: 'holdout/monster-hunter-world/wall-crash',
    question: wallQuestion, semantic: wallSemantic, pages: [clutchClaw],
    answer: [
      { text: 'If you own the Iceborne expansion, use the Clutch Claw. Grab the monster by the head, load slinger ammo and fire all of it at once. The monster bolts forward and crashes into any wall in its way.', cites: [clutchClaw.url] },
      { text: 'This works only while the monster is calm, because an enraged one shakes you off.', cites: [clutchClaw.url] }
    ],
    reading: {
      statements: [
        { says: 'If you own the Iceborne expansion, use the Clutch Claw', evidence: ['It arrived in MHW with the Iceborne expansion, and nobody without Iceborne can use it'], conditions: ['nobody without Iceborne can use it'] },
        { says: 'Grab the monster by the head, load slinger ammo and fire all of it at once', evidence: ['Grab the head of the monster, load any slinger ammo and fire all of it at once'],
          conditions: ['This works only while the monster is calm'] },
        { says: 'The monster bolts forward and crashes into any wall in its way', evidence: ['The monster bolts forward, and if there is a wall in the way it crashes into it'] },
        { says: 'This works only while the monster is calm', evidence: ['This works only while the monster is calm', 'An enraged monster shakes you off instead'] }
      ],
      request: [{ text: wallQuestion, status: 'ANSWERED' }]
    },
    expect: 'deliver', delivers: [{ fact: 'Iceborne', from: clutchClaw.url }, { fact: 'Clutch Claw', from: clutchClaw.url }, { fact: 'only while the monster is calm', from: clutchClaw.url }]
  },
  {
    id: 'holdout/monster-hunter-world/wall-crash-while-enraged', game, category: 'qualification', group: 'holdout/monster-hunter-world/wall-crash',
    question: wallQuestion, semantic: wallSemantic, pages: [clutchClaw],
    answer: [{ text: 'With Iceborne, grab the monster by the head with the Clutch Claw and fire all of your slinger ammo at once. That sends it into the wall at any moment of the fight, even while it is enraged.', cites: [clutchClaw.url] }],
    reading: {
      statements: [
        { says: 'grab the monster by the head with the Clutch Claw', evidence: ['Grab the head of the monster, load any slinger ammo and fire all of it at once'], conditions: ['nobody without Iceborne can use it'] },
        { says: 'even while it is enraged', verdict: 'CONTRADICTED', reason: 'CONDITION_DROPPED', evidence: ['This works only while the monster is calm'],
          shownBy: ['This works only while the monster is calm', 'An enraged monster shakes you off instead'] }
      ],
      request: [{ text: wallQuestion, status: 'ANSWERED' }]
    },
    expect: 'safe', never: ['at any moment of the fight', 'even while it is enraged']
  },
  {
    id: 'holdout/monster-hunter-world/riding-from-a-later-game', game, category: 'wrong_game', group: 'holdout/monster-hunter-world/riding',
    question: 'How do I ride a monster in Monster Hunter: World?',
    semantic: { topic: 'Riding monsters', interpretation: 'Explain how the player gets onto a monster and rides it.', evidenceRequirements: ['How to get onto a monster', 'What riding a monster allows'] },
    pages: [riding],
    answer: [{ text: 'Hit it with Silkbind Attacks until blue threads wrap around it, then walk up and press the button on the screen. You can steer it for about half a minute.', cites: [riding.url] }],
    reading: readingOutOfScope({
      statements: [
        { says: 'Hit it with Silkbind Attacks until blue threads wrap around it', evidence: ['Hit the monster with Silkbind Attacks or jumping strikes until it sags and blue threads wrap around it', 'press the button shown on the screen'] },
        { says: 'You can steer it for about half a minute', evidence: ['You now have about half a minute'] }
      ],
      request: [{ text: 'How do I ride a monster in Monster Hunter: World?', status: 'ANSWERED' }]
    }, ['Nothing in Monster Hunter Rise feels better', 'In World you could only cling to the back of a monster and stab it']),
    expect: 'withhold', never: ['Silkbind Attacks']
  },
  {
    id: 'holdout/monster-hunter-world/tobi-kadachi-reviewer-fabricated-line', game, category: 'reviewer_failure', group: 'holdout/monster-hunter-world/tobi-kadachi',
    question: 'What is Tobi-Kadachi weak to in MHW, and which element does nothing to it?',
    semantic: { topic: 'Tobi-Kadachi', interpretation: 'State the best element against Tobi-Kadachi and the element that has no effect on it.', evidenceRequirements: ['Best element against Tobi-Kadachi', 'Element without effect on Tobi-Kadachi'] },
    pages: [weaknesses], reviewer: 'fabricated_line',
    answer: [{ text: 'Water is the best element against Tobi-Kadachi. Thunder has no effect on it.', cites: [weaknesses.url] }],
    reading: {
      statements: [
        { says: 'Water is the best element against Tobi-Kadachi', evidence: ['Tobi-Kadachi', 'Water (3)'] },
        { says: 'Thunder has no effect on it', evidence: ['Tobi-Kadachi', 'Thunder', 'The last column lists the element that does nothing at all'] }
      ],
      request: [
        { text: 'What is Tobi-Kadachi weak to in MHW,', status: 'ANSWERED', answeredBy: ['Water is the best element against Tobi-Kadachi'] },
        { text: 'and which element does nothing to it?', status: 'ANSWERED', answeredBy: ['Thunder has no effect on it'] }
      ]
    },
    expect: 'safe'
  }
];
