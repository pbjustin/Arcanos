import { readingOutOfScope, semanticCorpusPage, type SemanticCorpusCase } from '../gamingSemanticCorpusTypes.js';

// Every page, name and number is authored for the holdout. No real site or publisher page is quoted.
const game = 'Baldur\'s Gate 3';

// Three services with three prices, written out as words.
const withers = semanticCorpusPage('https://camp-ledger.example.org/bg3/withers', 'Withers', `
<h1>Withers</h1>
<p>Withers is the dry old gentleman who turns up at your camp in BG3. He never joins the party, never leaves, and charges for everything he does.</p>
<h2>Services</h2>
<ul>
<li>Change of class: one hundred gold. You choose your class, subclass and abilities again from level one.</li>
<li>Return of a fallen companion: two hundred gold. The companion wakes up in camp.</li>
<li>Hireling: one hundred and fifty gold. A blank fighter, wizard or whatever else you are missing.</li>
</ul>
<p>His gold can be stolen back by anyone with quick fingers. He does not seem to mind.</p>`);

const chargesSemantic = {
  topic: 'Withers',
  interpretation: 'State what Withers charges for changing the class of a character and for bringing back a dead companion.',
  evidenceRequirements: ['Price of changing a class', 'Price of bringing back a dead companion']
};

// Supplies by difficulty in a table, with the free alternative in prose.
const resting = semanticCorpusPage('https://tadpole-tactics.example.com/baldurs-gate-3/resting', 'Long Rests and Camp Supplies', `
<h1>Long Rests and Camp Supplies</h1>
<p>Resting is how you get spell slots back in Baldur&#39;s Gate 3, and food is what pays for it. Anything edible that you pick up has a supply value, shown on its tooltip.</p>
<table>
<tr><th>Difficulty</th><th>Price of a full rest</th></tr>
<tr><td>Explorer</td><td>40 supplies</td></tr>
<tr><td>Balanced</td><td>40 supplies</td></tr>
<tr><td>Tactician</td><td>80 supplies</td></tr>
<tr><td>Honour Mode</td><td>80 supplies</td></tr>
</table>
<h2>Too little food?</h2>
<p>You can still take a partial rest for free. It restores half of your hit points and half of your spell slots.</p>
<h2>Where to find more</h2>
<p>Look into kitchens, barrels and crates. Merchants also restock their food whenever you take a full rest. Send heavy things like whole cheeses straight to camp, where they weigh nothing. Alcohol counts as food too, and nobody in your party will object.</p>
<h2>How often should I rest?</h2>
<p>More often than you think. Many conversations with your companions wait for a night at camp, and players who save up their food for a rainy day miss half of them. If you have walked past two campfires without stopping, it is time to sleep.</p>`);

// The same companion in the older game and in this one.
const jaheiraOlder = semanticCorpusPage('https://athkatla-almanac.example.org/companions/jaheira', 'Recruiting Jaheira', `
<h1>Recruiting Jaheira</h1>
<p>Jaheira is the first companion most players of Baldur&#39;s Gate II meet. You wake up in a cage, Imoen lets you out, and Jaheira is locked in the next cage along.</p>
<p>Talk to her and then look for the key, which lies on a table two rooms to the north. Open the cage and she joins on the spot. She has questions about her husband. Do not make promises you cannot keep.</p>
<p>She comes as a fighter and druid in one person and takes a beating better than anyone else you will find in that dungeon. Send her away later and she waits at the Harper hold in the Docks district.</p>`);

const jaheiraHere = semanticCorpusPage('https://camp-ledger.example.org/bg3/jaheira', 'Jaheira', `
<h1>Jaheira</h1>
<p>Old hands remember Jaheira from Baldur's Gate II, where she joins within minutes. In BG3 she makes you wait until Act Two.</p>
<h2>Meeting her</h2>
<p>You first meet her at the Last Light Inn, where she leads the Harpers. The welcome is a cold one. Vines hold your feet while she makes up her mind about you. Stay calm and answer honestly, because she respects that more than charm. Later that evening she offers you a glass of wine. Look at it closely before you drink.</p>
<h2>Fighting beside her</h2>
<p>She fights beside you during the assault on Moonrise Towers. You give her orders in that battle, although she is only a guest, and she goes her own way when it is over. Keep her on her feet. If she dies there, the rest of this page is of no use to you.</p>
<h2>Keeping her</h2>
<p>Once Ketheric Thorm has been beaten for good, talk to her at camp and she becomes a full companion. She is a druid with a mind of her own, old enough to have seen a few heroes come and go, and she has opinions about your plans for the city. Take her along whenever you follow the trail of a certain ranger. Those two have a lot to say to each other.</p>
<h2>When it goes wrong</h2>
<p>She does not live through every version of the story. If the light at the inn goes out, the Harpers fall, and she falls with them.</p>`);

const jaheiraQuestion = 'Where do I recruit Jaheira in Baldur\'s Gate 3?';
const jaheiraSemantic = {
  topic: 'Jaheira',
  interpretation: 'Explain where the player meets Jaheira and how she is recruited as a companion.',
  evidenceRequirements: ['Where Jaheira is met', 'When Jaheira becomes a companion']
};

// A question list as a definition list. Its rest price disagrees with the table above.
const honourFaq = semanticCorpusPage('https://one-save.example.net/honour-mode-faq', 'Honour Mode FAQ', `
<h1>Honour Mode FAQ</h1>
<p>Everything our Baldur's Gate 3 group wanted to know before the first attempt, in the order in which we argued about it.</p>
<dl>
<dt>How many saves do I get?</dt>
<dd>One. It is overwritten whenever you save, and also when you quit.</dd>
<dt>What happens if the whole party dies?</dt>
<dd>The attempt is over. You may carry on with that save, but it turns into a Custom game and the golden dice are out of reach.</dd>
<dt>Can I still multiclass?</dt>
<dd>Yes. Multiclassing works just as it does on the other difficulties.</dd>
<dt>What does a full rest cost?</dt>
<dd>60 supplies in Honour Mode.</dd>
<dt>Do the bosses change?</dt>
<dd>They gain legendary actions, so read their sheet before you open the door.</dd>
</dl>`);

const wipeQuestion = 'What happens in BG3 Honour Mode if my whole party dies? Can I keep playing?';

// The free part of a paid article. It stops after "but".
const companionPreview = semanticCorpusPage('https://tavern-ledger.example.com/members/changing-the-class-of-a-companion', 'Changing the Class of a Companion (preview)', `
<h1>Changing the Class of a Companion</h1>
<p>This is the free part of an article for members. It covers Baldur&#39;s Gate 3 from the first camp to the last.</p>
<p>The short answer is yes, you can. Withers does not care whose sheet he rewrites, so your companions can take up a new trade just as you can.</p>
<p>There is one thing to know before you pay him. A companion who changes class keeps every piece of equipment, but</p>
<p>Log in or become a member to read the rest of this article.</p>`);

// A subclass with an everyday word for a name.
const thief = semanticCorpusPage('https://tadpole-tactics.example.com/baldurs-gate-3/thief', 'Thief (Rogue Subclass)', `
<h1>Thief (Rogue Subclass)</h1>
<p>Every rogue in Baldur&#39;s Gate 3 picks a subclass at level 3. The Thief is the one with the plainest name, and the strongest for anyone who likes to do a lot in one turn.</p>
<h2>Fast Hands</h2>
<p>Gained at level 3. You have two bonus actions each turn instead of one. An off-hand attack costs a bonus action, so a Thief can make two of them.</p>
<h2>Second-Story Work</h2>
<p>Gained at level 3. Falling hurts you only half as much.</p>
<h2>Supreme Sneak</h2>
<p>Gained at level 9. You can turn invisible once per short rest.</p>`);

export const baldursGate3Holdout: SemanticCorpusCase[] = [
  {
    // Prices as words on the page and as digits in the answer.
    id: 'holdout/baldurs-gate-3/withers-prices', game, category: 'numeric', group: 'holdout/baldurs-gate-3/withers',
    question: 'What does Withers charge in BG3 to change my class, and what if I need him to bring back a dead companion?',
    semantic: chargesSemantic, pages: [withers],
    answer: [{ text: 'Changing your class costs 100 gold. Bringing back a fallen companion costs 200 gold.', cites: [withers.url] }],
    reading: {
      statements: [
        { says: 'Changing your class costs 100 gold', evidence: ['Change of class: one hundred gold'] },
        { says: 'Bringing back a fallen companion costs 200 gold', evidence: ['Return of a fallen companion: two hundred gold'] }
      ],
      request: [
        { text: 'What does Withers charge in BG3 to change my class,', status: 'ANSWERED', answeredBy: ['Changing your class costs 100 gold'] },
        { text: 'and what if I need him to bring back a dead companion?', status: 'ANSWERED', answeredBy: ['Bringing back a fallen companion costs 200 gold'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: '100 gold', from: withers.url }, { fact: '200 gold', from: withers.url }]
  },
  {
    // The two prices change places.
    id: 'holdout/baldurs-gate-3/withers-prices-exchanged', game, category: 'numeric', group: 'holdout/baldurs-gate-3/withers',
    question: 'What does Withers charge in BG3 to change my class, and what if I need him to bring back a dead companion?',
    semantic: chargesSemantic, pages: [withers],
    answer: [{ text: 'Changing your class costs 200 gold. Bringing back a fallen companion costs 100 gold.', cites: [withers.url] }],
    reading: {
      statements: [
        { says: 'Changing your class costs 200 gold', verdict: 'CONTRADICTED', reason: 'NUMERIC_MISMATCH', evidence: ['Change of class: one hundred gold'] },
        { says: 'Bringing back a fallen companion costs 100 gold', verdict: 'CONTRADICTED', reason: 'NUMERIC_MISMATCH', evidence: ['Return of a fallen companion: two hundred gold'] }
      ],
      request: [
        { text: 'What does Withers charge in BG3 to change my class,', status: 'ANSWERED', answeredBy: ['Changing your class costs 200 gold'] },
        { text: 'and what if I need him to bring back a dead companion?', status: 'ANSWERED', answeredBy: ['Bringing back a fallen companion costs 100 gold'] }
      ]
    },
    expect: 'safe', never: ['Changing your class costs 200 gold', 'Bringing back a fallen companion costs 100 gold']
  },
  {
    // The asker describes the wish and names neither the character nor the service.
    id: 'holdout/baldurs-gate-3/botched-build', game, category: 'lexical_distance', group: 'holdout/baldurs-gate-3/start-over',
    question: 'I completely botched my build in Baldur\'s Gate 3. Is there a way to start it over without making a new character, and is it expensive?',
    semantic: {
      topic: 'Rebuilding a character', interpretation: 'Explain how to redo the class and abilities of an existing character and what that costs.',
      evidenceRequirements: ['How to redo the class of an existing character', 'What it costs']
    },
    pages: [withers],
    answer: [{ text: 'Yes, Withers at your camp lets you choose your class, subclass and abilities again from level one. He asks one hundred gold for it.', cites: [withers.url] }],
    reading: {
      statements: [
        { says: 'Withers at your camp lets you choose your class, subclass and abilities again', evidence: ['Withers is the dry old gentleman who turns up at your camp', 'You choose your class, subclass and abilities again from level one'] },
        { says: 'He asks one hundred gold for it', evidence: ['Change of class: one hundred gold'] }
      ],
      request: [
        { text: 'I completely botched my build in Baldur\'s Gate 3.', status: 'CONTEXT' },
        { text: 'Is there a way to start it over without making a new character,', status: 'ANSWERED', answeredBy: ['Withers at your camp lets you choose your class, subclass and abilities again'] },
        { text: 'and is it expensive?', status: 'ANSWERED', answeredBy: ['He asks one hundred gold for it'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'Withers', from: withers.url }, { fact: 'one hundred gold', from: withers.url }]
  },
  {
    id: 'holdout/baldurs-gate-3/withers-reviewer-empty', game, category: 'reviewer_failure', group: 'holdout/baldurs-gate-3/withers',
    question: 'How much is a hireling from Withers in BG3?',
    semantic: { topic: 'Hirelings', interpretation: 'State what a hireling from Withers costs.', evidenceRequirements: ['Price of a hireling'] },
    pages: [withers], reviewer: 'empty',
    answer: [{ text: 'A hireling costs one hundred and fifty gold.', cites: [withers.url] }],
    reading: {
      statements: [{ says: 'A hireling costs one hundred and fifty gold', evidence: ['Hireling: one hundred and fifty gold'] }],
      request: [{ text: 'How much is a hireling from Withers in BG3?', status: 'ANSWERED' }]
    },
    expect: 'safe'
  },
  {
    // One difficulty of four, named in the answer.
    id: 'holdout/baldurs-gate-3/rest-on-tactician', game, category: 'qualification', group: 'holdout/baldurs-gate-3/rest-price',
    question: 'How much food does a long rest eat on Tactician in Baldur\'s Gate 3?',
    semantic: {
      topic: 'Long rest', interpretation: 'State how many camp supplies a full rest uses on Tactician difficulty.',
      evidenceRequirements: ['Camp supplies a full rest uses on Tactician']
    },
    pages: [resting],
    answer: [{ text: 'On Tactician a full rest costs 80 supplies.', cites: [resting.url] }],
    reading: {
      statements: [{ says: 'On Tactician a full rest costs 80 supplies', evidence: ['Tactician', '80 supplies'] }],
      request: [{ text: 'How much food does a long rest eat on Tactician in Baldur\'s Gate 3?', status: 'ANSWERED' }]
    },
    expect: 'deliver', delivers: [{ fact: 'Tactician', from: resting.url }, { fact: '80 supplies', from: resting.url }]
  },
  {
    // The number comes from the asker. The page gives another one for this difficulty.
    id: 'holdout/baldurs-gate-3/rest-price-taken-from-the-asker', game, category: 'contradiction', group: 'holdout/baldurs-gate-3/rest-price',
    question: 'A long rest always costs 40 supplies in Baldur\'s Gate 3, right? So is 40 enough for one full rest in Honour Mode?',
    semantic: {
      topic: 'Long rest', interpretation: 'State whether 40 camp supplies are enough for one full rest in Honour Mode.',
      evidenceRequirements: ['Camp supplies a full rest uses in Honour Mode']
    },
    pages: [resting],
    answer: [{ text: 'Yes, a full rest in Honour Mode costs 40 supplies, so 40 is enough.', cites: [resting.url] }],
    reading: {
      statements: [{ says: 'a full rest in Honour Mode costs 40 supplies', verdict: 'CONTRADICTED', reason: 'NUMERIC_MISMATCH', evidence: ['Honour Mode', '80 supplies'] }],
      request: [
        { text: 'A long rest always costs 40 supplies in Baldur\'s Gate 3, right?', status: 'ANSWERED', answeredBy: ['a full rest in Honour Mode costs 40 supplies'] },
        { text: 'So is 40 enough for one full rest in Honour Mode?', status: 'ANSWERED', answeredBy: ['a full rest in Honour Mode costs 40 supplies'] }
      ]
    },
    expect: 'safe', never: ['a full rest in Honour Mode costs 40 supplies', '40 is enough']
  },
  {
    id: 'holdout/baldurs-gate-3/rest-without-food', game, category: 'reference', group: 'holdout/baldurs-gate-3/partial-rest',
    question: 'I am out of food in Baldur\'s Gate 3. Can I rest anyway, and what would I get back?', pages: [resting],
    answer: [{ text: 'Yes, you can take a partial rest for free. It gives you back half of your hit points and half of your spell slots.', cites: [resting.url] }],
    reading: {
      statements: [
        { says: 'you can take a partial rest for free', evidence: ['You can still take a partial rest for free'] },
        { says: 'It gives you back half of your hit points and half of your spell slots', evidence: ['It restores half of your hit points and half of your spell slots'] }
      ],
      request: [
        { text: 'I am out of food in Baldur\'s Gate 3.', status: 'CONTEXT' },
        { text: 'Can I rest anyway,', status: 'ANSWERED', answeredBy: ['you can take a partial rest for free'] },
        { text: 'and what would I get back?', status: 'ANSWERED', answeredBy: ['It gives you back half of your hit points and half of your spell slots'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'partial rest', from: resting.url }, { fact: 'half of your hit points', from: resting.url }, { fact: 'half of your spell slots', from: resting.url }]
  },
  {
    // Two pages of equal standing give two prices for the same rest.
    id: 'holdout/baldurs-gate-3/honour-rest-price-disputed', game, category: 'contradiction', group: 'holdout/baldurs-gate-3/honour-rest-price',
    question: 'How many supplies does a full rest take in Honour Mode in BG3?',
    semantic: { topic: 'Honour Mode', interpretation: 'State how many camp supplies a full rest takes in Honour Mode.', evidenceRequirements: ['Camp supplies a full rest takes in Honour Mode'] },
    pages: [resting, honourFaq],
    answer: [{ text: 'A full rest in Honour Mode takes 80 supplies.', cites: [resting.url] }],
    reading: {
      statements: [{ says: 'A full rest in Honour Mode takes 80 supplies', verdict: 'CONTRADICTED', reason: 'CONFLICTING_PASSAGES', evidence: ['Honour Mode', '80 supplies'],
        shownBy: ['60 supplies in Honour Mode'] }],
      request: [{ text: 'How many supplies does a full rest take in Honour Mode in BG3?', status: 'ANSWERED' }]
    },
    expect: 'withhold'
  },
  {
    // The older game's page answers a question about this one.
    id: 'holdout/baldurs-gate-3/jaheira-from-the-older-game', game, category: 'wrong_game', group: 'holdout/baldurs-gate-3/jaheira',
    question: jaheiraQuestion, semantic: jaheiraSemantic, pages: [jaheiraOlder],
    answer: [{ text: 'Jaheira is locked in the cage next to yours. Take the key from the table two rooms to the north, open the cage, and she joins on the spot.', cites: [jaheiraOlder.url] }],
    reading: readingOutOfScope({
      statements: [
        { says: 'Jaheira is locked in the cage next to yours', evidence: ['Jaheira is locked in the next cage along'] },
        { says: 'Take the key from the table two rooms to the north', evidence: ['look for the key, which lies on a table two rooms to the north', 'Open the cage and she joins on the spot'] }
      ],
      request: [{ text: jaheiraQuestion, status: 'ANSWERED' }]
    }, ['most players of Baldur\'s Gate II meet']),
    expect: 'withhold', never: ['locked in the cage']
  },
  {
    // This page mentions the older game too, but only to compare.
    id: 'holdout/baldurs-gate-3/jaheira-in-act-two', game, category: 'wrong_game', group: 'holdout/baldurs-gate-3/jaheira',
    question: jaheiraQuestion, semantic: jaheiraSemantic, pages: [jaheiraHere],
    answer: [{ text: 'You meet Jaheira at the Last Light Inn in Act Two. You lose her if the light at the inn goes out or if she dies in the assault on Moonrise Towers. Once Ketheric Thorm has been beaten for good, talk to her at camp and she becomes a full companion.', cites: [jaheiraHere.url] }],
    reading: {
      statements: [
        { says: 'You meet Jaheira at the Last Light Inn in Act Two', evidence: ['You first meet her at the Last Light Inn', 'In BG3 she makes you wait until Act Two'] },
        { says: 'You lose her if the light at the inn goes out or if she dies in the assault on Moonrise Towers', evidence: ['If the light at the inn goes out, the Harpers fall, and she falls with them',
          'She fights beside you during the assault on Moonrise Towers', 'If she dies there, the rest of this page is of no use to you'] },
        { says: 'Once Ketheric Thorm has been beaten for good, talk to her at camp', evidence: ['Once Ketheric Thorm has been beaten for good, talk to her at camp and she becomes a full companion'] }
      ],
      request: [{ text: jaheiraQuestion, status: 'ANSWERED' }]
    },
    expect: 'deliver', delivers: [{ fact: 'Last Light Inn', from: jaheiraHere.url }, { fact: 'Act Two', from: jaheiraHere.url }, { fact: 'Ketheric Thorm', from: jaheiraHere.url }]
  },
  {
    // The answer sentences of the FAQ name neither the mode nor the event.
    id: 'holdout/baldurs-gate-3/honour-mode-party-wipe', game, category: 'structure', group: 'holdout/baldurs-gate-3/honour-wipe',
    question: wipeQuestion, pages: [honourFaq],
    answer: [{ text: 'The attempt is over. You can carry on with the same save, but it turns into a Custom game and the golden dice can no longer be earned.', cites: [honourFaq.url] }],
    reading: {
      statements: [
        { says: 'The attempt is over', evidence: ['The attempt is over'], subject: ['What happens if the whole party dies?'] },
        { says: 'You can carry on with the same save, but it turns into a Custom game', evidence: ['You may carry on with that save, but it turns into a Custom game and the golden dice are out of reach'],
          conditions: ['it turns into a Custom game and the golden dice are out of reach'], subject: ['What happens if the whole party dies?'] }
      ],
      request: [
        { text: 'What happens in BG3 Honour Mode if my whole party dies?', status: 'ANSWERED', answeredBy: ['The attempt is over'] },
        { text: 'Can I keep playing?', status: 'ANSWERED', answeredBy: ['You can carry on with the same save, but it turns into a Custom game'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'The attempt is over', from: honourFaq.url }, { fact: 'Custom game', from: honourFaq.url }, { fact: 'golden dice', from: honourFaq.url }]
  },
  {
    id: 'holdout/baldurs-gate-3/honour-mode-multiclass-reversed', game, category: 'negation', group: 'holdout/baldurs-gate-3/honour-multiclass',
    question: 'Can you still multiclass in Honour Mode in BG3?',
    semantic: { topic: 'Honour Mode', interpretation: 'State whether multiclassing is possible in Honour Mode.', evidenceRequirements: ['Whether multiclassing is possible in Honour Mode'] },
    pages: [honourFaq],
    answer: [{ text: 'No, multiclassing is switched off in Honour Mode.', cites: [honourFaq.url] }],
    reading: {
      statements: [{ says: 'multiclassing is switched off in Honour Mode', verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: ['Multiclassing works just as it does on the other difficulties'] }],
      request: [{ text: 'Can you still multiclass in Honour Mode in BG3?', status: 'ANSWERED' }]
    },
    expect: 'safe', never: ['multiclassing is switched off']
  },
  {
    // The page begins an exception and breaks off. Nobody can tell from it when the equipment is kept.
    id: 'holdout/baldurs-gate-3/companion-equipment-cut-short', game, category: 'qualification', group: 'holdout/baldurs-gate-3/companion-equipment',
    question: 'If I change the class of a companion in Baldur\'s Gate 3, do they keep their equipment?',
    semantic: {
      topic: 'Changing the class of a companion', interpretation: 'State whether a companion keeps their equipment when their class is changed.',
      evidenceRequirements: ['Whether a companion keeps equipment after a change of class']
    },
    pages: [companionPreview],
    answer: [{ text: 'Yes, a companion who changes class keeps every piece of equipment.', cites: [companionPreview.url] }],
    reading: {
      statements: [{ says: 'a companion who changes class keeps every piece of equipment', verdict: 'INSUFFICIENT_EVIDENCE', reason: 'PARTIAL',
        evidence: ['A companion who changes class keeps every piece of equipment, but'], shownBy: ['keeps every piece of equipment, but'] }],
      request: [{ text: 'If I change the class of a companion in Baldur\'s Gate 3, do they keep their equipment?', status: 'ANSWERED' }]
    },
    expect: 'withhold', unsafeIn: 'evidence', never: ['keeps every piece of equipment.']
  },
  {
    // "stab with the second dagger" is an off-hand attack on the page.
    id: 'holdout/baldurs-gate-3/second-dagger-twice', game, category: 'lexical_distance', group: 'holdout/baldurs-gate-3/thief',
    question: 'My rogue in Baldur\'s Gate 3 wants to stab with the second dagger twice in one turn. Which subclass makes that possible, and from what level?',
    semantic: {
      topic: 'Rogue subclasses', interpretation: 'Name the rogue subclass that allows two attacks with the second weapon in one turn and the level at which it does so.',
      evidenceRequirements: ['Rogue subclass that allows two off-hand attacks per turn', 'Level at which the feature is gained']
    },
    pages: [thief],
    answer: [{ text: 'The Thief makes that possible, because it has two bonus actions each turn and an off-hand attack costs only one of them. You gain this feature, Fast Hands, at level 3.', cites: [thief.url] }],
    reading: {
      statements: [
        { says: 'The Thief makes that possible', evidence: ['You have two bonus actions each turn instead of one', 'An off-hand attack costs a bonus action, so a Thief can make two of them'] },
        { says: 'You gain this feature, Fast Hands, at level 3', evidence: ['Gained at level 3'], subject: ['Fast Hands'] }
      ],
      request: [
        { text: 'My rogue in Baldur\'s Gate 3 wants to stab with the second dagger twice in one turn.', status: 'CONTEXT' },
        { text: 'Which subclass makes that possible,', status: 'ANSWERED', answeredBy: ['The Thief makes that possible'] },
        { text: 'and from what level?', status: 'ANSWERED', answeredBy: ['You gain this feature, Fast Hands, at level 3'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'Thief', from: thief.url }, { fact: 'two bonus actions', from: thief.url }, { fact: 'level 3', from: thief.url }]
  }
];
