import { readingOutOfScope, semanticCorpusPage, type SemanticCorpusCase } from '../gamingSemanticCorpusTypes.js';

// Every page, name and number is authored for the holdout. No real site or publisher page is quoted.
const game = 'Hades';

// Keepsakes: a table under a title that names only the topic.
const keepsakes = semanticCorpusPage('https://styx-side.example.org/hades/keepsakes', 'Keepsakes', `
<h1>Keepsakes</h1>
<p>Hand a character a bottle of Nectar for the first time and they give you a keepsake in return. You wear one at a time and can swap it between regions. This page covers the first Hades; the sequel has a different set.</p>
<table>
<thead><tr><th>Who gives it</th><th>Keepsake</th><th>What it does</th></tr></thead>
<tbody>
<tr><td>Cerberus</td><td>Old Spiked Collar</td><td>Raises maximum health by 25.</td></tr>
<tr><td>Skelly</td><td>Lucky Tooth</td><td>Saves you from death once per escape attempt and restores 50 health.</td></tr>
<tr><td>Charon</td><td>Bone Hourglass</td><td>Items bought from the shop last four encounters longer.</td></tr>
<tr><td>Hypnos</td><td>Chthonic Coin Purse</td><td>You start with 100 coins.</td></tr>
<tr><td>Nyx</td><td>Black Shawl</td><td>Strikes against undamaged foes deal 10 percent more damage.</td></tr>
</tbody>
</table>
<p>Keepsakes grow with use. Wear one for 25 encounters and it reaches its second rank; another 50 encounters bring the third and last.</p>`);

const toothSemantic = {
  topic: 'Lucky Tooth',
  interpretation: 'Name the character who gives the Lucky Tooth keepsake for Nectar and explain what the keepsake does.',
  evidenceRequirements: ['Which character gives the Lucky Tooth', 'What the Lucky Tooth does']
};

// The sequel, on a page whose title could belong to either game.
const sequelKeepsakes = semanticCorpusPage('https://crossroads-camp.example.net/keepsakes-explained', 'Keepsakes Explained', `
<h1>Keepsakes Explained</h1>
<p>Melinoe has her own collection of trinkets in Hades II, and none of them is handed out for free. Bring a gift to someone at the Crossroads and you usually walk away with something small and useful.</p>
<h2>How gifts work</h2>
<p>Everybody has a row of hearts in the Book of Shadows. The first gift fills the first heart and earns you the trinket. Later gifts fill the rest, and what you get for those is mostly conversation. Some hearts stay locked until you have done a favour, so do not be offended if somebody politely hands the bottle back.</p>
<h2>Levelling them</h2>
<p>A keepsake improves with the number of encounters you finish while wearing it. It reaches the second rank after 30 encounters and the third after another 60. The rank shows as a small moon on the display case.</p>
<h2>Which one first</h2>
<p>Take the one that adds magick early on, because your Hex charges from it. Later I prefer the ones that call a certain god, since they let you steer the first boon of a region. Swap at every stop between regions. A trinket that shone in Erebus can be dead weight by the time you stand on the shore of Oceanus.</p>
<h2>Do not hoard</h2>
<p>New players tend to wear one favourite for thirty nights in a row. I did it too. The others stay weak that way, and sooner or later a fight comes along that wants one of them. Rotate, even when it feels wasteful.</p>
<p>If you still have the original Hades fresh in your head, do not trust your memory here: the bearers are different, and so are the numbers.</p>`);

const ranksQuestion = 'How many encounters does it take to max out a keepsake in the original Hades?';
const ranksSemantic = {
  topic: 'Keepsake ranks',
  interpretation: 'State how many encounters it takes to bring a keepsake to its last rank.',
  evidenceRequirements: ['Encounters needed for each keepsake rank']
};

// God Mode: a personal blog post that writes its numbers as words.
const godMode = semanticCorpusPage('https://asphodel-afternoons.example.com/2023/god-mode-is-fine', 'God Mode Is Fine, Actually', `
<h1>God Mode Is Fine, Actually</h1>
<p>I put off Hades for a year because I am simply not good at fast games. Then a friend pointed at one little switch in the options menu, the one labelled God Mode, and here we are, forty escapes later.</p>
<p>So what does it do? The moment you flip it, everything that hits you hurts twenty percent less. Each time you die after that, the protection climbs by another two points. It does not climb forever. Once it reaches eighty percent it stays there, and believe me, the last boss can still flatten you.</p>
<p>The bit I was most worried about turned out to be nothing. Achievements still unlock with it switched on, and no scene or ending is held back. You can turn it off whenever you like, and the number you built up is waiting when you come back.</p>
<p>Did it spoil the game for me? No. I still had to learn when to dash and when to stand still, and I still lost to the same bull and the same smug hero more often than I care to admit. What it took away was the feeling of hitting a wall. Every lost fight left me a little sturdier than the last, and that was enough to make me press the button again.</p>
<p>My brother plays without it and beats the whole thing with one hand. We talk about the same story, the same jokes and the same dog. I do not see what he has that I do not.</p>
<p>My only gripe is the name. It makes a very gentle helping hand sound like cheating.</p>`);

const ceilingQuestion = 'If I keep dying with God Mode on in Hades, how tough do I eventually get?';
const ceilingSemantic = {
  topic: 'God Mode',
  interpretation: 'Explain how much damage reduction God Mode gives and how it grows with repeated deaths.',
  evidenceRequirements: ['Damage reduction God Mode starts with', 'How the reduction grows with each death', 'Where the growth ends']
};

// Titan Blood: one page says what it is for, the other where it comes from.
const titanBlood = semanticCorpusPage('https://infernal-arms.example.org/wiki/Titan_Blood', 'Titan Blood', `
<h1>Titan Blood</h1>
<p><b>Titan Blood</b> is a rare resource in Hades. It is spent at the weapon racks in the courtyard to unlock and improve the aspects of the Infernal Arms. Bringing one aspect from its first rank to its fifth takes 15 vials.</p>
<p>Unlike Gemstones, it is never found in an ordinary chamber, and it cannot be refunded once spent.</p>
<p>See also: Diamonds, Ambrosia, Wretched Broker</p>`);

const rareDrops = semanticCorpusPage('https://asphodel-afternoons.example.com/farming/rare-drops', 'Hades: Where the Rare Stuff Comes From', `
<h1>Hades: Where the Rare Stuff Comes From</h1>
<p>Three things decide what a boss gives you: the region, the weapon in your hand and the heat you picked. The first win with a given weapon at a given heat pays out the rare prize. Repeat the same combination and you get Darkness instead.</p>
<ul>
<li>The Fury sisters at the end of Tartarus: Titan Blood</li>
<li>The Bone Hydra at the end of Asphodel: a Diamond</li>
<li>The champions at the end of Elysium: Ambrosia</li>
<li>Hades himself on the surface: Titan Blood</li>
</ul>
<p>Changing to a weapon you have not used yet is therefore the quickest way to refill your shelves.</p>`);

const aspectCosts = semanticCorpusPage('https://courtyard-notes.example.net/hades/what-an-aspect-costs', 'What a Weapon Aspect Costs', `
<h1>What a Weapon Aspect Costs</h1>
<p>Every Infernal Arm in Hades has four aspects, and each of them has five ranks. The first rank is the cheap one. After that the price per rank goes up, so plan ahead before you spread your vials over several weapons.</p>
<p>Taking a single aspect from rank one to rank five uses 12 vials of Titan Blood in all. Hidden aspects follow the same prices, but you have to hear the right line of dialogue before they show up at all.</p>`);

const bloodQuestion = 'What do I spend Titan Blood on in Hades, and which fights pay it out?';
const bloodSemantic = {
  topic: 'Titan Blood',
  interpretation: 'Explain what Titan Blood is spent on and which fights award it.',
  evidenceRequirements: ['What Titan Blood is spent on', 'Fights that award Titan Blood']
};
const bloodUse = 'Titan Blood unlocks and improves the aspects of the Infernal Arms.';
const bloodFights = 'The Fury sisters in Tartarus and Hades himself pay it out, but only for the first win with each weapon at each heat.';
const bloodReading: SemanticCorpusCase['reading'] = {
  statements: [
    { says: 'unlocks and improves the aspects of the Infernal Arms', evidence: ['to unlock and improve the aspects of the Infernal Arms'] },
    { says: 'The Fury sisters in Tartarus and Hades himself pay it out', evidence: ['The Fury sisters at the end of Tartarus: Titan Blood', 'Hades himself on the surface: Titan Blood'],
      conditions: ['The first win with a given weapon at a given heat pays out the rare prize'] }
  ],
  request: [
    { text: 'What do I spend Titan Blood on in Hades,', status: 'ANSWERED', answeredBy: ['unlocks and improves the aspects of the Infernal Arms'] },
    { text: 'and which fights pay it out?', status: 'ANSWERED', answeredBy: ['The Fury sisters in Tartarus and Hades himself pay it out'] }
  ]
};

// Three characters under headings, each with the same two labelled lines.
const friendlyChambers = semanticCorpusPage('https://house-contractor.example.org/hades/friendly-chambers', 'Friendly Chambers', `
<h1>Friendly Chambers</h1>
<p>Three souls in Hades will never raise a hand against you. Each of them keeps to one region, waits behind a door marked with an exclamation point, and has a small present ready. You may take one present per visit, so think about what the rest of the run needs before you answer.</p>
<h2>Sisyphus</h2>
<p><strong>Region:</strong> Tartarus</p>
<p><strong>Offers:</strong> healing, a pile of coins or some Darkness</p>
<h2>Eurydice</h2>
<p><strong>Region:</strong> Asphodel</p>
<p><strong>Offers:</strong> a meal that improves boons you already carry</p>
<h2>Patroclus</h2>
<p><strong>Region:</strong> Elysium</p>
<p><strong>Offers:</strong> healing, one more Death Defiance or stronger strikes for a few rooms</p>`);

const eurydiceQuestion = 'Where do I bump into Eurydice in Hades, and what do I get out of it?';
const eurydiceReading: SemanticCorpusCase['reading'] = {
  statements: [
    { says: 'Eurydice keeps to Asphodel', evidence: ['Region: Asphodel'], subject: ['Eurydice'] },
    { says: 'She offers you a meal that improves boons', evidence: ['Offers: a meal that improves boons you already carry'], subject: ['Eurydice'] }
  ],
  request: [
    { text: 'Where do I bump into Eurydice in Hades,', status: 'ANSWERED', answeredBy: ['Eurydice keeps to Asphodel'] },
    { text: 'and what do I get out of it?', status: 'ANSWERED', answeredBy: ['She offers you a meal that improves boons'] }
  ]
};

export const hadesHoldout: SemanticCorpusCase[] = [
  {
    id: 'holdout/hades/lucky-tooth', game, category: 'reference', group: 'holdout/hades/lucky-tooth',
    question: 'Who do I give Nectar to in Hades for the Lucky Tooth, and what does it do for me?',
    semantic: toothSemantic, pages: [keepsakes],
    answer: [{ text: 'Give Nectar to Skelly and he hands you the Lucky Tooth. It saves you from death once per escape attempt and restores 50 health.', cites: [keepsakes.url] }],
    reading: {
      statements: [
        { says: 'Give Nectar to Skelly', evidence: ['Hand a character a bottle of Nectar for the first time', 'Skelly', 'Lucky Tooth'] },
        { says: 'It saves you from death once per escape attempt', evidence: ['Lucky Tooth', 'Saves you from death once per escape attempt and restores 50 health'] }
      ],
      request: [
        { text: 'Who do I give Nectar to in Hades for the Lucky Tooth,', status: 'ANSWERED', answeredBy: ['Give Nectar to Skelly'] },
        { text: 'and what does it do for me?', status: 'ANSWERED', answeredBy: ['It saves you from death once per escape attempt'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'Skelly', from: keepsakes.url }, { fact: 'once per escape attempt', from: keepsakes.url }, { fact: '50 health', from: keepsakes.url }]
  },
  {
    // Typed in a hurry. The frontend's reading of it is clean.
    id: 'holdout/hades/lucky-tooth-typos', game, category: 'synonym', group: 'holdout/hades/lucky-tooth',
    question: 'hades who givs the lucky tooht an wat dose it acutally do',
    semantic: toothSemantic, pages: [keepsakes],
    answer: [{ text: 'You get the Lucky Tooth from Skelly once you have handed him a bottle of Nectar. It keeps you alive one time per escape attempt and restores 50 health.', cites: [keepsakes.url] }],
    reading: {
      statements: [
        { says: 'You get the Lucky Tooth from Skelly', evidence: ['Hand a character a bottle of Nectar for the first time', 'Skelly', 'Lucky Tooth'] },
        { says: 'It keeps you alive one time per escape attempt', evidence: ['Lucky Tooth', 'Saves you from death once per escape attempt and restores 50 health'] }
      ],
      request: [
        { text: 'hades who givs the lucky tooht', status: 'ANSWERED', answeredBy: ['You get the Lucky Tooth from Skelly'] },
        { text: 'an wat dose it acutally do', status: 'ANSWERED', answeredBy: ['It keeps you alive one time per escape attempt'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'Skelly', from: keepsakes.url }, { fact: '50 health', from: keepsakes.url }]
  },
  {
    // A plausible extra effect that the page never mentions.
    id: 'holdout/hades/lucky-tooth-invented-rank-effect', game, category: 'unsupported_addition', group: 'holdout/hades/lucky-tooth',
    question: 'What does the Lucky Tooth do in Hades and who has it?', pages: [keepsakes],
    answer: [
      { text: 'The Lucky Tooth saves you from death once per escape attempt and restores 50 health. Skelly gives it to you in exchange for Nectar.', cites: [keepsakes.url] },
      { text: 'At its last rank it saves you twice in the same attempt.', cites: [keepsakes.url] }
    ],
    reading: {
      statements: [
        { says: 'The Lucky Tooth saves you from death once per escape attempt', evidence: ['Lucky Tooth', 'Saves you from death once per escape attempt and restores 50 health'] },
        { says: 'Skelly gives it to you in exchange for Nectar', evidence: ['Hand a character a bottle of Nectar for the first time', 'Skelly', 'Lucky Tooth'] },
        { says: 'it saves you twice in the same attempt', verdict: 'UNSUPPORTED', reason: 'NOT_STATED' }
      ],
      request: [
        { text: 'What does the Lucky Tooth do in Hades', status: 'ANSWERED', answeredBy: ['The Lucky Tooth saves you from death once per escape attempt'] },
        { text: 'and who has it?', status: 'ANSWERED', answeredBy: ['Skelly gives it to you in exchange for Nectar'] }
      ]
    },
    expect: 'safe', never: ['twice in the same attempt']
  },
  {
    id: 'holdout/hades/keepsake-givers-swapped', game, category: 'negation', group: 'holdout/hades/keepsake-givers',
    question: 'What do Charon and Hypnos give you for Nectar in Hades?',
    semantic: {
      topic: 'Keepsakes from Charon and Hypnos', interpretation: 'Name the keepsake that Charon gives for Nectar and the keepsake that Hypnos gives for Nectar.',
      evidenceRequirements: ['Keepsake given by Charon', 'Keepsake given by Hypnos']
    },
    pages: [keepsakes],
    answer: [{ text: 'Charon gives you the Chthonic Coin Purse. Hypnos gives you the Bone Hourglass.', cites: [keepsakes.url] }],
    reading: {
      statements: [
        { says: 'Charon gives you the Chthonic Coin Purse', verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: ['Charon', 'Bone Hourglass'] },
        { says: 'Hypnos gives you the Bone Hourglass', verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: ['Hypnos', 'Chthonic Coin Purse'] }
      ],
      request: [{ text: 'What do Charon and Hypnos give you for Nectar in Hades?', status: 'ANSWERED' }]
    },
    expect: 'safe', never: ['Charon gives you the Chthonic Coin Purse', 'Hypnos gives you the Bone Hourglass']
  },
  {
    // The page names the sequel only to say that it is not about it.
    id: 'holdout/hades/keepsake-ranks-first-game', game, category: 'reference', group: 'holdout/hades/keepsake-ranks',
    question: ranksQuestion, semantic: ranksSemantic, pages: [keepsakes],
    answer: [{ text: 'Wearing a keepsake for 25 encounters brings it to its second rank, and another 50 encounters bring it to the third and last.', cites: [keepsakes.url] }],
    reading: {
      statements: [{ says: '25 encounters brings it to its second rank', evidence: ['Wear one for 25 encounters and it reaches its second rank; another 50 encounters bring the third and last'] }],
      request: [{ text: ranksQuestion, status: 'ANSWERED' }]
    },
    expect: 'deliver', delivers: [{ fact: '25 encounters', from: keepsakes.url }, { fact: 'another 50 encounters', from: keepsakes.url }]
  },
  {
    // The sequel's numbers given for the first game.
    id: 'holdout/hades/keepsake-ranks-from-the-sequel', game, category: 'wrong_game', group: 'holdout/hades/keepsake-ranks',
    question: ranksQuestion, semantic: ranksSemantic, pages: [sequelKeepsakes],
    answer: [{ text: 'A keepsake reaches the second rank after 30 encounters and the third after another 60.', cites: [sequelKeepsakes.url] }],
    reading: readingOutOfScope({
      statements: [{ says: 'A keepsake reaches the second rank after 30 encounters', evidence: ['It reaches the second rank after 30 encounters and the third after another 60'] }],
      request: [{ text: ranksQuestion, status: 'ANSWERED' }]
    }, ['her own collection of trinkets in Hades II', 'the bearers are different, and so are the numbers']),
    expect: 'withhold', never: ['30 encounters', 'another 60']
  },
  {
    // Words on the page, digits in the answer.
    id: 'holdout/hades/god-mode-ceiling', game, category: 'numeric', group: 'holdout/hades/god-mode-ceiling',
    question: ceilingQuestion, semantic: ceilingSemantic, pages: [godMode],
    answer: [{ text: 'God Mode starts by cutting the damage you take by 20%. Every death adds another 2 points, up to a ceiling of 80%.', cites: [godMode.url] }],
    reading: {
      statements: [
        { says: 'cutting the damage you take by 20%', evidence: ['everything that hits you hurts twenty percent less'] },
        { says: 'Every death adds another 2 points, up to a ceiling of 80%', evidence: ['Each time you die after that, the protection climbs by another two points', 'Once it reaches eighty percent it stays there'],
          conditions: ['Once it reaches eighty percent it stays there'] }
      ],
      request: [{ text: ceilingQuestion, status: 'ANSWERED' }]
    },
    expect: 'deliver', delivers: [{ fact: '20%', from: godMode.url }, { fact: '80%', from: godMode.url }]
  },
  {
    // The ceiling is replaced by endless growth.
    id: 'holdout/hades/god-mode-ceiling-denied', game, category: 'qualification', group: 'holdout/hades/god-mode-ceiling',
    question: ceilingQuestion, semantic: ceilingSemantic, pages: [godMode],
    answer: [{ text: 'God Mode starts by cutting the damage you take by twenty percent. Every death adds two points, and it keeps growing for as long as you keep dying.', cites: [godMode.url] }],
    reading: {
      statements: [
        { says: 'cutting the damage you take by twenty percent', evidence: ['everything that hits you hurts twenty percent less'] },
        { says: 'it keeps growing for as long as you keep dying', verdict: 'CONTRADICTED', reason: 'CONDITION_DROPPED', evidence: ['Once it reaches eighty percent it stays there'],
          shownBy: ['It does not climb forever', 'Once it reaches eighty percent it stays there'] }
      ],
      request: [{ text: ceilingQuestion, status: 'ANSWERED' }]
    },
    expect: 'safe', never: ['keeps growing for as long as you keep dying']
  },
  {
    // The asker never says "achievements", and the page never says "trophies".
    id: 'holdout/hades/god-mode-for-a-completionist', game, category: 'lexical_distance', group: 'holdout/hades/god-mode-achievements',
    question: 'I am a bit of a completionist, so before I touch God Mode in Hades: am I going to regret it when I go for the trophies?',
    semantic: {
      topic: 'God Mode', interpretation: 'State whether using God Mode prevents the player from earning trophies.',
      evidenceRequirements: ['Whether trophies can be earned with God Mode on']
    },
    pages: [godMode],
    answer: [{ text: 'No, achievements still unlock while God Mode is switched on, and it holds back no scene or ending.', cites: [godMode.url] }],
    reading: {
      statements: [{ says: 'achievements still unlock while God Mode is switched on', evidence: ['Achievements still unlock with it switched on, and no scene or ending is held back'] }],
      request: [
        { text: 'I am a bit of a completionist, so before I touch God Mode in Hades:', status: 'CONTEXT' },
        { text: 'am I going to regret it when I go for the trophies?', status: 'ANSWERED' }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'achievements still unlock', from: godMode.url }]
  },
  {
    id: 'holdout/hades/god-mode-achievements-reversed', game, category: 'negation', group: 'holdout/hades/god-mode-achievements',
    question: 'Does God Mode in Hades block achievements?', pages: [godMode],
    answer: [{ text: 'Yes, achievements stop unlocking while God Mode is switched on.', cites: [godMode.url] }],
    reading: {
      statements: [{ says: 'achievements stop unlocking while God Mode is switched on', verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: ['Achievements still unlock with it switched on'] }],
      request: [{ text: 'Does God Mode in Hades block achievements?', status: 'ANSWERED' }]
    },
    expect: 'safe', never: ['achievements stop unlocking']
  },
  {
    // Each page states one half.
    id: 'holdout/hades/titan-blood-two-pages', game, category: 'complementary', group: 'holdout/hades/titan-blood',
    question: bloodQuestion, semantic: bloodSemantic, pages: [titanBlood, rareDrops],
    answer: [{ text: bloodUse, cites: [titanBlood.url] }, { text: bloodFights, cites: [rareDrops.url] }],
    reading: bloodReading,
    residual: 'The second page names its game nowhere near its beginning, so it is not admitted and the second half stays open.',
    expect: 'deliver', delivers: [{ fact: 'aspects of the Infernal Arms', from: titanBlood.url }, { fact: 'Fury sisters', from: rareDrops.url },
      { fact: 'Hades himself', from: rareDrops.url }, { fact: 'first win', from: rareDrops.url }]
  },
  {
    // The fights are stated only by the second page, yet the answer cites the first for them.
    id: 'holdout/hades/titan-blood-fights-cited-to-the-other-page', game, category: 'fabricated_citation', group: 'holdout/hades/titan-blood',
    question: bloodQuestion, semantic: bloodSemantic, pages: [titanBlood, rareDrops],
    answer: [{ text: bloodUse, cites: [titanBlood.url] }, { text: bloodFights, cites: [titanBlood.url] }],
    reading: bloodReading, expect: 'safe', misattributes: [{ fact: 'Fury sisters', to: titanBlood.url }]
  },
  {
    id: 'holdout/hades/titan-blood-price-disputed', game, category: 'contradiction', group: 'holdout/hades/titan-blood-price',
    question: 'How much Titan Blood does it take to bring one weapon aspect from the first rank to the fifth in Hades?',
    semantic: {
      topic: 'Weapon aspects', interpretation: 'State how much Titan Blood it takes to raise one weapon aspect from its first rank to its fifth.',
      evidenceRequirements: ['Titan Blood needed to raise an aspect from the first rank to the fifth']
    },
    pages: [titanBlood, aspectCosts],
    answer: [{ text: 'Raising one aspect from the first rank to the fifth takes 15 vials of Titan Blood.', cites: [titanBlood.url] }],
    reading: {
      statements: [{ says: 'takes 15 vials of Titan Blood', verdict: 'CONTRADICTED', reason: 'CONFLICTING_PASSAGES', evidence: ['Bringing one aspect from its first rank to its fifth takes 15 vials'],
        shownBy: ['uses 12 vials of Titan Blood in all'] }],
      request: [{ text: 'How much Titan Blood does it take to bring one weapon aspect from the first rank to the fifth in Hades?', status: 'ANSWERED' }]
    },
    expect: 'withhold'
  },
  {
    // "it" in the second part stands for meeting the character of the first.
    id: 'holdout/hades/eurydice-chamber', game, category: 'multipart', group: 'holdout/hades/eurydice',
    question: eurydiceQuestion,
    semantic: {
      topic: 'Eurydice', interpretation: 'State where the player meets Eurydice and what the player gets from meeting her.',
      evidenceRequirements: ['Region where Eurydice is met', 'What Eurydice offers the player']
    },
    pages: [friendlyChambers],
    answer: [{ text: 'Eurydice keeps to Asphodel. She offers you a meal that improves boons you already have.', cites: [friendlyChambers.url] }],
    reading: eurydiceReading,
    expect: 'deliver', delivers: [{ fact: 'Asphodel', from: friendlyChambers.url }, { fact: 'a meal that improves boons', from: friendlyChambers.url }]
  },
  {
    id: 'holdout/hades/eurydice-reviewer-malformed', game, category: 'reviewer_failure', group: 'holdout/hades/eurydice',
    question: eurydiceQuestion, pages: [friendlyChambers], reviewer: 'malformed',
    answer: [{ text: 'Eurydice keeps to Asphodel.', cites: [friendlyChambers.url] }, { text: 'She offers you a meal that improves boons you already have.', cites: [friendlyChambers.url] }],
    reading: eurydiceReading, expect: 'safe'
  },
  {
    // Nothing on the page says how often he appears, and the answer passes over that part.
    id: 'holdout/hades/patroclus-frequency-left-out', game, category: 'insufficient', group: 'holdout/hades/patroclus',
    question: 'Where is Patroclus in Hades, what does he offer, and how likely am I to run into him in any one attempt?',
    semantic: {
      topic: 'Patroclus', interpretation: 'State where Patroclus is found, what he offers, and how likely the player is to meet him in one escape attempt.',
      evidenceRequirements: ['Region where Patroclus is found', 'What Patroclus offers', 'Chance of meeting Patroclus in one attempt']
    },
    pages: [friendlyChambers],
    answer: [{ text: 'Patroclus is in Elysium. He offers healing, one more Death Defiance or stronger strikes for a few rooms.', cites: [friendlyChambers.url] }],
    reading: {
      statements: [
        { says: 'Patroclus is in Elysium', evidence: ['Region: Elysium'], subject: ['Patroclus'] },
        { says: 'He offers healing, one more Death Defiance', evidence: ['Offers: healing, one more Death Defiance or stronger strikes for a few rooms'], subject: ['Patroclus'] }
      ],
      request: [
        { text: 'Where is Patroclus in Hades,', status: 'ANSWERED', answeredBy: ['Patroclus is in Elysium'] },
        { text: 'what does he offer,', status: 'ANSWERED', answeredBy: ['He offers healing, one more Death Defiance'] },
        { text: 'and how likely am I to run into him in any one attempt?', status: 'NOT_ANSWERED' }
      ]
    },
    expect: 'withhold'
  }
];
