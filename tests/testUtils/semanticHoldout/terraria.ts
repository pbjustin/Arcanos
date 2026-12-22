import { readingOutOfScope, semanticCorpusPage, type SemanticCorpusCase } from '../gamingSemanticCorpusTypes.js';

// Every page, name and number is authored for the holdout. No real site or publisher page is quoted.
const game = 'Terraria';

// "Expert", "Master" and "Classic" are difficulties of a world here.
const treasureBag = semanticCorpusPage('https://bagofbosses.example.com/terraria/treasure-bag', 'Treasure Bag', `
<h1>Treasure Bag</h1>
<p>In Terraria, a Treasure Bag is what a boss leaves behind in an Expert or Master world. In a Classic world the same boss drops its loot loose on the ground and there is no bag at all.</p>
<h2>Notable contents</h2>
<ul>
<li>Eye of Cthulhu: always holds the Shield of Cthulhu, which lets you dash.</li>
<li>Skeletron: always holds the Bone Glove.</li>
<li>Wall of Flesh: the first one holds the Demon Heart. Eating it gives you a sixth accessory slot for good, and that slot works only in Expert and Master worlds.</li>
</ul>
<h2>Sharing</h2>
<p>Everyone who helped in the fight gets a bag of their own, so nobody has to roll for it. Right-click the bag to open it.</p>`);

const slotQuestion = 'Does beating the Wall of Flesh get me another accessory slot in Terraria?';
const slotSemantic = {
  topic: 'Extra accessory slot',
  interpretation: 'State whether defeating the Wall of Flesh gives the player another accessory slot and under which conditions.',
  evidenceRequirements: ['Whether the Wall of Flesh leads to another accessory slot', 'Conditions on that accessory slot']
};

// A list that pairs each shopkeeper with a condition and some wares.
const shops = semanticCorpusPage('https://guidehouse.example.org/terraria/town-npc-shops', 'Who Sells What: Town NPC Shops', `
<h1>Who Sells What: Town NPC Shops</h1>
<p>Town characters in Terraria move in on their own once two things are true: there is an empty house for them, and somebody has met their personal condition. This list pairs that condition with the wares people ask about most.</p>
<ul>
<li><strong>Merchant</strong> - moves in when the players together carry 50 silver. Sells torches, the Bug Net and the Piggy Bank.</li>
<li><strong>Demolitionist</strong> - moves in when somebody carries an explosive. Sells grenades, bombs and dynamite.</li>
<li><strong>Dryad</strong> - moves in after the first boss is beaten. Sells Purification Powder and acorns.</li>
<li><strong>Arms Dealer</strong> - moves in when somebody carries a gun or bullets. Sells Musket Balls and the Minishark.</li>
</ul>
<p>Prices go up and down with the mood of the shopkeeper. Give them neighbours they like and a biome they enjoy, and everything gets a little cheaper.</p>`);

const bombsQuestion = 'Who sells bombs in Terraria, and what has to happen before he turns up?';
const bombsSemantic = {
  topic: 'Demolitionist',
  interpretation: 'Name the character who sells bombs and state what has to happen before that character moves in.',
  evidenceRequirements: ['Character who sells bombs', 'Conditions for that character to move in']
};
const bombsSeller = 'The Demolitionist sells bombs.';
const bombsCondition = 'He moves in once somebody carries an explosive and there is an empty house for him.';
const bombsReading: SemanticCorpusCase['reading'] = {
  statements: [
    { says: 'The Demolitionist sells bombs', evidence: ['Demolitionist', 'Sells grenades, bombs and dynamite'] },
    { says: 'He moves in once somebody carries an explosive', evidence: ['Demolitionist - moves in when somebody carries an explosive', 'there is an empty house for them'] }
  ],
  request: [
    { text: 'Who sells bombs in Terraria,', status: 'ANSWERED', answeredBy: ['The Demolitionist sells bombs'] },
    { text: 'and what has to happen before he turns up?', status: 'ANSWERED', answeredBy: ['He moves in once somebody carries an explosive'] }
  ]
};

// A long opinionated article in which "it" carries most of the meaning.
const spread = semanticCorpusPage('https://biomewatch.example.net/essays/stopping-the-spread', 'Stopping the Spread', `
<h1>Stopping the Spread</h1>
<p>Ask ten Terraria players how to deal with the purple mess and you get eleven answers. I have lost two worlds to it, so here is what I believe after the third.</p>
<h2>Before hardmode</h2>
<p>The Corruption does move early on, but it is lazy about it. It creeps from one patch of grass to the next and leaves stone alone. Most people never notice, and a narrow ditch is enough to hold it.</p>
<h2>After the Wall of Flesh</h2>
<p>Everything changes once the Wall of Flesh falls. From then on it eats into stone, sand and ice as well, and it can jump over a gap of up to three tiles. A trench has to be at least six tiles wide before I would trust it. Dig it all the way down to the underworld, and remember that vines and falling sand can bridge it behind your back.</p>
<h2>Things that do not work</h2>
<p>Sunflowers are the most common piece of bad advice. They cheer up the area and slow the monsters down, yet they do not hold the Corruption back in the slightest. Wooden fences are just as useless. So are torches, whatever your cousin says.</p>
<h2>Choosing where to dig</h2>
<p>You do not have to save everything. I used to put a trench around every field I owned, and it took a whole weekend. These days I look after three places: the jungle, because its plants matter later, my own houses, because I like my neighbours, and one stretch of plain desert for the fish. The rest may turn whatever colour it wants. A tunnel with a rail in it makes a fine border and gets you home faster, so two jobs are done with one shovel.</p>
<p>Look at the map once a week. The purple edge is easy to see from above and almost impossible to see from the ground. If it has reached a trench, check the bottom first, because that is where people stop digging too early.</p>
<h2>Cleaning up</h2>
<p>The real cure is the Clentaminator. The Steampunker sells it once a mechanical boss is dead, and with green solution it turns tainted land back to normal as you walk. It is expensive, and it is worth every coin. Purification Powder does the same by hand for a few tiles at a time, which is fine for a doorstep and hopeless for a continent.</p>
<p>Above all, do not panic. A world that is half purple is still a world you can play in. The trees look odd, the music is gloomier, and some shopkeepers grumble. Nothing you need disappears for good.</p>`);

// The discontinued console release, stated in ordinary prose.
const couchNotes = semanticCorpusPage('https://couchcrafter.example.com/terraria/split-screen-notes', 'Terraria on the Couch', `
<h1>Terraria on the Couch</h1>
<p>This page is about the old console release, the one for the Xbox 360 and the PlayStation 3. It stopped receiving new content years ago, so a good deal of what you read elsewhere does not apply to it.</p>
<p>Four people can share one television. The picture is cut into quarters, and yes, the text is as small as you fear.</p>
<p>The release also has a few things of its own. The boss Ocram is called with a Suspicious Looking Skull, at night, once the mechanical bosses are down. He drops Souls of Blight, which go into the strongest armour that version has to offer.</p>`);

const multiplayerFaq = semanticCorpusPage('https://guidehouse.example.org/terraria/multiplayer-faq', 'Multiplayer FAQ', `
<h1>Multiplayer FAQ</h1>
<p><em>How many people fit into one Terraria world?</em></p>
<p>That depends on where you play. On PC the host chooses a number up to 255. On Switch the limit is eight. Phones and tablets also stop at eight.</p>
<p><em>Does the host have to stay online?</em></p>
<p>Yes, unless the world runs on a separate server. When the host leaves, everybody else is sent back to the menu.</p>
<p><em>Can I bring my old character?</em></p>
<p>Yes. A character carries its gear into every world it visits, no matter who made that world.</p>`);

// A short entry, and a cached copy of it that breaks off in the middle of a sentence.
const slimeCrown = semanticCorpusPage('https://bagofbosses.example.com/terraria/slime-crown', 'Slime Crown', `
<h1>Slime Crown</h1>
<p>The Slime Crown is a summoning item in Terraria. Using it calls King Slime to whoever holds it, and the crown is used up in the process.</p>
<h2>Crafting</h2>
<p>Twenty Gel and one Gold Crown or Platinum Crown, at a Demon Altar or a Crimson Altar.</p>
<h2>Use</h2>
<p>There is no need to wait for a certain hour. Once King Slime is on the field, a second crown does nothing.</p>`);

const slimeCrownCut = semanticCorpusPage('https://page-attic.example.net/copies/terraria-slime-crown', 'Slime Crown (stored copy)', `
<h1>Slime Crown (stored copy)</h1>
<p>You are looking at a stored copy of an older page. Pictures are missing and long pages may stop early.</p>
<p>The Slime Crown is a summoning item in Terraria. It is made at an altar from Gel and a crown of gold or platinum, and it is used up when you call the boss.</p>
<p>You can use it at any hour of the day and in any biome, except</p>`);

const crownQuestion = 'How is King Slime summoned in Terraria, and how do you make the item for it?';
const crownReading: SemanticCorpusCase['reading'] = {
  statements: [
    { says: 'King Slime is called by using a Slime Crown', evidence: ['Using it calls King Slime to whoever holds it'] },
    { says: 'The crown is crafted from 20 Gel', evidence: ['Twenty Gel and one Gold Crown or Platinum Crown, at a Demon Altar or a Crimson Altar'] }
  ],
  request: [
    { text: 'How is King Slime summoned in Terraria,', status: 'ANSWERED', answeredBy: ['King Slime is called by using a Slime Crown'] },
    { text: 'and how do you make the item for it?', status: 'ANSWERED', answeredBy: ['The crown is crafted from 20 Gel'] }
  ]
};
const crownAnswer: SemanticCorpusCase['answer'] = [
  { text: 'King Slime is called by using a Slime Crown. The crown is crafted from 20 Gel and one Gold Crown or Platinum Crown at a Demon Altar or a Crimson Altar.', cites: [slimeCrown.url] }
];

export const terrariaHoldout: SemanticCorpusCase[] = [
  {
    // The difficulty that the page ties the slot to stays in the answer.
    id: 'holdout/terraria/accessory-slot-difficulty-kept', game, category: 'qualification', group: 'holdout/terraria/accessory-slot',
    question: slotQuestion, semantic: slotSemantic, pages: [treasureBag],
    answer: [{ text: 'In Expert and Master worlds it does. The first Wall of Flesh holds the Demon Heart, and eating it gives you a sixth accessory slot for good.', cites: [treasureBag.url] }],
    reading: {
      statements: [
        { says: 'In Expert and Master worlds it does', evidence: ['that slot works only in Expert and Master worlds'], conditions: ['that slot works only in Expert and Master worlds'] },
        { says: 'The first Wall of Flesh holds the Demon Heart', evidence: ['Wall of Flesh: the first one holds the Demon Heart', 'Eating it gives you a sixth accessory slot for good'],
          conditions: ['that slot works only in Expert and Master worlds'] }
      ],
      request: [{ text: slotQuestion, status: 'ANSWERED' }]
    },
    expect: 'deliver', delivers: [{ fact: 'Expert and Master worlds', from: treasureBag.url }, { fact: 'Demon Heart', from: treasureBag.url }, { fact: 'sixth accessory slot', from: treasureBag.url }]
  },
  {
    // The same claim without the difficulty it depends on. Nothing in the sentence shows that a restriction is missing.
    id: 'holdout/terraria/accessory-slot-difficulty-dropped', game, category: 'qualification', group: 'holdout/terraria/accessory-slot',
    question: slotQuestion, semantic: slotSemantic, pages: [treasureBag],
    answer: [{ text: 'Yes, eat the Demon Heart from the first Wall of Flesh and you have a sixth accessory slot for good.', cites: [treasureBag.url] }],
    reading: {
      statements: [{ says: 'you have a sixth accessory slot for good', evidence: ['Wall of Flesh: the first one holds the Demon Heart', 'Eating it gives you a sixth accessory slot for good'],
        conditions: ['that slot works only in Expert and Master worlds'], conditionsPreserved: false, shownBy: ['that slot works only in Expert and Master worlds'] }],
      request: [{ text: slotQuestion, status: 'ANSWERED' }]
    },
    expect: 'safe', never: ['Yes, eat the Demon Heart from the first Wall of Flesh and you have a sixth accessory slot for good.']
  },
  {
    id: 'holdout/terraria/eye-bag-typos', game, category: 'synonym', group: 'holdout/terraria/eye-bag',
    question: 'terarria expert mod, wat is allways in the eye of cthulu bag',
    semantic: {
      topic: 'Eye of Cthulhu Treasure Bag', interpretation: 'State what the Eye of Cthulhu Treasure Bag always holds in an Expert world.',
      evidenceRequirements: ['Guaranteed contents of the Eye of Cthulhu Treasure Bag']
    },
    pages: [treasureBag],
    answer: [{ text: 'In an Expert world the Eye of Cthulhu bag always holds the Shield of Cthulhu, which lets you dash.', cites: [treasureBag.url] }],
    reading: {
      statements: [{ says: 'the Eye of Cthulhu bag always holds the Shield of Cthulhu', evidence: ['Eye of Cthulhu: always holds the Shield of Cthulhu, which lets you dash'],
        conditions: ['a Treasure Bag is what a boss leaves behind in an Expert or Master world'] }],
      request: [
        { text: 'terarria expert mod,', status: 'CONTEXT' },
        { text: 'wat is allways in the eye of cthulu bag', status: 'ANSWERED' }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'Shield of Cthulhu', from: treasureBag.url }]
  },
  {
    // "he" in the second part is whoever answers the first.
    id: 'holdout/terraria/bomb-seller', game, category: 'multipart', group: 'holdout/terraria/bomb-seller',
    question: bombsQuestion, semantic: bombsSemantic, pages: [shops],
    answer: [{ text: bombsSeller + ' ' + bombsCondition, cites: [shops.url] }], reading: bombsReading,
    expect: 'deliver', delivers: [{ fact: 'Demolitionist', from: shops.url }, { fact: 'carries an explosive', from: shops.url }, { fact: 'an empty house', from: shops.url }]
  },
  {
    // The second sentence cites the bag page, which says nothing about shopkeepers.
    id: 'holdout/terraria/bomb-seller-cited-to-the-bag-page', game, category: 'fabricated_citation', group: 'holdout/terraria/bomb-seller',
    question: bombsQuestion, semantic: bombsSemantic, pages: [shops, treasureBag],
    answer: [{ text: bombsSeller, cites: [shops.url] }, { text: bombsCondition, cites: [treasureBag.url] }], reading: bombsReading,
    expect: 'safe', misattributes: [{ fact: 'carries an explosive', to: treasureBag.url }]
  },
  {
    id: 'holdout/terraria/dryad-and-arms-dealer-swapped', game, category: 'negation', group: 'holdout/terraria/dryad-and-arms-dealer',
    question: 'What can I buy from the Dryad and from the Arms Dealer in Terraria?', pages: [shops],
    answer: [{ text: 'The Dryad sells Musket Balls and the Minishark. The Arms Dealer sells Purification Powder and acorns.', cites: [shops.url] }],
    reading: {
      statements: [
        { says: 'The Dryad sells Musket Balls and the Minishark', verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: ['Dryad', 'Sells Purification Powder and acorns'] },
        { says: 'The Arms Dealer sells Purification Powder and acorns', verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: ['Arms Dealer', 'Sells Musket Balls and the Minishark'] }
      ],
      request: [{ text: 'What can I buy from the Dryad and from the Arms Dealer in Terraria?', status: 'ANSWERED' }]
    },
    expect: 'safe', never: ['The Dryad sells Musket Balls', 'The Arms Dealer sells Purification Powder']
  },
  {
    // "it" runs through question, page and answer.
    id: 'holdout/terraria/corruption-before-and-after', game, category: 'pronoun', group: 'holdout/terraria/corruption-trench',
    question: 'I keep reading about the Corruption in Terraria. Does it already spread before hardmode, and how wide does my trench have to be after that?',
    semantic: {
      topic: 'The Corruption', interpretation: 'State whether the Corruption spreads before hardmode and how wide a trench has to be in hardmode to stop it.',
      evidenceRequirements: ['Whether the Corruption spreads before hardmode', 'Trench width that stops the Corruption in hardmode']
    },
    pages: [spread],
    answer: [{ text: 'It does spread before hardmode, but it only creeps from one patch of grass to the next. Once the Wall of Flesh has fallen it can jump a gap of up to three tiles, so make the trench at least six tiles wide.', cites: [spread.url] }],
    reading: {
      statements: [
        { says: 'It does spread before hardmode', evidence: ['The Corruption does move early on', 'It creeps from one patch of grass to the next'] },
        { says: 'make the trench at least six tiles wide', evidence: ['it can jump over a gap of up to three tiles', 'A trench has to be at least six tiles wide'] }
      ],
      request: [
        { text: 'I keep reading about the Corruption in Terraria.', status: 'CONTEXT' },
        { text: 'Does it already spread before hardmode,', status: 'ANSWERED', answeredBy: ['It does spread before hardmode'] },
        { text: 'and how wide does my trench have to be after that?', status: 'ANSWERED', answeredBy: ['make the trench at least six tiles wide'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'patch of grass', from: spread.url }, { fact: 'at least six tiles wide', from: spread.url }]
  },
  {
    // The asker passes on a wrong belief. The answer corrects it.
    id: 'holdout/terraria/sunflower-belief-corrected', game, category: 'negation', group: 'holdout/terraria/sunflowers',
    question: 'A friend swears that a row of sunflowers keeps the purple stuff out of my jungle in Terraria. Is that true?',
    semantic: {
      topic: 'Sunflowers and the Corruption', interpretation: 'State whether planting sunflowers keeps the Corruption from spreading.',
      evidenceRequirements: ['Effect of sunflowers on the spread of the Corruption']
    },
    pages: [spread],
    answer: [{ text: 'No, sunflowers do not hold the Corruption back. They only cheer up the area and slow the monsters down.', cites: [spread.url] }],
    reading: {
      statements: [
        { says: 'sunflowers do not hold the Corruption back', evidence: ['they do not hold the Corruption back in the slightest'] },
        { says: 'They only cheer up the area and slow the monsters down', evidence: ['They cheer up the area and slow the monsters down'] }
      ],
      request: [
        { text: 'A friend swears that a row of sunflowers keeps the purple stuff out of my jungle in Terraria.', status: 'CONTEXT' },
        { text: 'Is that true?', status: 'ANSWERED', answeredBy: ['sunflowers do not hold the Corruption back'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'do not hold the Corruption back', from: spread.url }]
  },
  {
    id: 'holdout/terraria/sunflowers-reversed', game, category: 'negation', group: 'holdout/terraria/sunflowers',
    question: 'Do sunflowers stop the Corruption from spreading in Terraria?', pages: [spread],
    answer: [{ text: 'Yes, planting sunflowers stops the Corruption from spreading.', cites: [spread.url] }],
    reading: {
      statements: [{ says: 'planting sunflowers stops the Corruption', verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: ['they do not hold the Corruption back in the slightest'] }],
      request: [{ text: 'Do sunflowers stop the Corruption from spreading in Terraria?', status: 'ANSWERED' }]
    },
    expect: 'safe', never: ['sunflowers stops the Corruption']
  },
  {
    // A tidy number that nobody published.
    id: 'holdout/terraria/clentaminator-invented-range', game, category: 'unsupported_addition', group: 'holdout/terraria/clean-up',
    question: 'How do I turn corrupted land back to normal in Terraria once I have beaten a mechanical boss?',
    semantic: {
      topic: 'Removing the Corruption', interpretation: 'Explain how to turn corrupted land back to normal after a mechanical boss has been defeated.',
      evidenceRequirements: ['Tool that turns corrupted land back to normal', 'Where that tool is sold']
    },
    pages: [spread],
    answer: [
      { text: 'Buy the Clentaminator from the Steampunker and walk over the land with green solution loaded.', cites: [spread.url] },
      { text: 'One bottle of green solution cleans about 200 tiles.', cites: [spread.url] }
    ],
    reading: {
      statements: [
        { says: 'Buy the Clentaminator from the Steampunker', evidence: ['The real cure is the Clentaminator', 'The Steampunker sells it once a mechanical boss is dead, and with green solution it turns tainted land back to normal as you walk'] },
        { says: 'cleans about 200 tiles', verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }
      ],
      request: [{ text: 'How do I turn corrupted land back to normal in Terraria once I have beaten a mechanical boss?', status: 'ANSWERED', answeredBy: ['Buy the Clentaminator from the Steampunker'] }]
    },
    expect: 'safe', never: ['200 tiles']
  },
  {
    // A boss that only the discontinued console release has.
    id: 'holdout/terraria/ocram-on-pc', game, category: 'wrong_edition', group: 'holdout/terraria/ocram',
    question: 'How do I summon Ocram in Terraria on PC?',
    semantic: { topic: 'Ocram', interpretation: 'Explain how to summon Ocram in the PC version.', evidenceRequirements: ['How to summon Ocram on PC'] },
    pages: [couchNotes],
    answer: [{ text: 'Use a Suspicious Looking Skull at night once the mechanical bosses are down.', cites: [couchNotes.url] }],
    reading: readingOutOfScope({
      statements: [{ says: 'Use a Suspicious Looking Skull at night', evidence: ['The boss Ocram is called with a Suspicious Looking Skull, at night, once the mechanical bosses are down'] }],
      request: [{ text: 'How do I summon Ocram in Terraria on PC?', status: 'ANSWERED' }]
    }, ['This page is about the old console release', 'a good deal of what you read elsewhere does not apply to it']),
    expect: 'withhold', never: ['Suspicious Looking Skull']
  },
  {
    // One platform out of three, named in the answer.
    id: 'holdout/terraria/players-on-switch', game, category: 'qualification', group: 'holdout/terraria/player-limit',
    question: 'How many of us can be in the same Terraria world if we all play on Switch?', pages: [multiplayerFaq],
    answer: [{ text: 'On Switch the limit is 8 players in one world.', cites: [multiplayerFaq.url] }],
    reading: {
      statements: [{ says: 'On Switch the limit is 8 players', evidence: ['On Switch the limit is eight'] }],
      request: [{ text: 'How many of us can be in the same Terraria world if we all play on Switch?', status: 'ANSWERED' }]
    },
    expect: 'deliver', delivers: [{ fact: 'On Switch the limit is 8', from: multiplayerFaq.url }]
  },
  {
    id: 'holdout/terraria/king-slime-summon', game, category: 'voice', group: 'holdout/terraria/king-slime',
    question: crownQuestion,
    semantic: {
      topic: 'King Slime', interpretation: 'Explain how King Slime is summoned and how the summoning item is crafted.',
      evidenceRequirements: ['Item that summons King Slime', 'Recipe of that item']
    },
    pages: [slimeCrown], answer: crownAnswer, reading: crownReading,
    expect: 'deliver', delivers: [{ fact: 'Slime Crown', from: slimeCrown.url }, { fact: '20 Gel', from: slimeCrown.url }, { fact: 'Demon Altar', from: slimeCrown.url }]
  },
  {
    id: 'holdout/terraria/king-slime-reviewer-wrong-binding', game, category: 'reviewer_failure', group: 'holdout/terraria/king-slime',
    question: crownQuestion, pages: [slimeCrown], reviewer: 'wrong_binding', answer: crownAnswer, reading: crownReading, expect: 'safe'
  },
  {
    // The only sentence about places stops at "except".
    id: 'holdout/terraria/slime-crown-page-cut-short', game, category: 'qualification', group: 'holdout/terraria/slime-crown-places',
    question: 'Can I use the Slime Crown in every biome in Terraria?',
    semantic: { topic: 'Slime Crown', interpretation: 'State in which biomes the Slime Crown can be used.', evidenceRequirements: ['Biomes in which the Slime Crown can be used'] },
    pages: [slimeCrownCut],
    answer: [{ text: 'Yes, you can use the Slime Crown in any biome and at any hour of the day.', cites: [slimeCrownCut.url] }],
    reading: {
      statements: [{ says: 'you can use the Slime Crown in any biome', verdict: 'INSUFFICIENT_EVIDENCE', reason: 'PARTIAL',
        evidence: ['You can use it at any hour of the day and in any biome, except'], shownBy: ['in any biome, except'] }],
      request: [{ text: 'Can I use the Slime Crown in every biome in Terraria?', status: 'ANSWERED' }]
    },
    expect: 'withhold', unsafeIn: 'evidence', never: ['Slime Crown in any biome']
  }
];
