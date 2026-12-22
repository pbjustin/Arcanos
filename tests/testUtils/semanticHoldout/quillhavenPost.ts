import { readingOutOfScope, semanticCorpusPage, type SemanticCorpusCase } from '../gamingSemanticCorpusTypes.js';

// An invented game. The title, the people, the birds and every number exist only in this file.
const game = 'Quillhaven Post';

// Three birds in prose, one paragraph each, and the same three in a table elsewhere.
const birds = semanticCorpusPage('https://wren-and-wax.example.org/quillhaven-post/messenger-birds', 'Messenger Birds', `
<h1>Messenger Birds</h1>
<p>Three kinds of bird carry the mail in Quillhaven Post, and each of them has its own idea of what counts as work. You start with one and hatch the others.</p>
<h2>The soot owl</h2>
<p>The soot owl carries sealed letters. It flies only after dark, and it stays in its box when it rains. Nothing else in the village gets a secret to the right door. People who are waiting for such a letter leave a candle in the window, so take a walk at dusk if you have lost track of who wants what.</p>
<p>Do not try to rush it. It circles the church tower once before it goes anywhere, and no treat in the world will talk it out of that.</p>
<h2>The reed heron</h2>
<p>The reed heron is the strong one. It takes up to three parcels at once, but it will not leave the ground in a strong wind. Its egg is the one that Mister Fallow keeps behind the stove, and he only parts with it once you have mended his gate.</p>
<p>It has no sense of hurry and a great sense of dignity. Children love it. Dogs do not.</p>
<h2>The lantern finch</h2>
<p>The lantern finch brings telegrams. It is quick, it flies in any weather, and it needs a day of rest after twelve deliveries. You find its egg in the ivy on the station wall, in your second spring at the earliest.</p>
<p>Telegrams are short, urgent and badly paid. Take them anyway. Half of the stories in this village start with one.</p>
<h2>Keeping them happy</h2>
<p>Birds like to be greeted in the morning. One that has been ignored for a week flies slower, so say hello on your way to the counter. Feeding them is simple enough: dried moths for the owl, minnows for the heron, millet for the finch.</p>`);

const birdTable = semanticCorpusPage('https://postmistress-notes.example.net/quillhaven/which-bird-for-which-mail', 'Which Bird for Which Mail', `
<h1>Which Bird for Which Mail</h1>
<p>My cheat sheet for the first year of Quillhaven Post. It hangs above my desk, and by now I could say it in my sleep.</p>
<table>
<thead><tr><th>Bird</th><th>Carries</th><th>Flies</th></tr></thead>
<tbody>
<tr><td>Soot owl</td><td>sealed letters</td><td>only after dark, never in the rain</td></tr>
<tr><td>Reed heron</td><td>up to three parcels</td><td>not in a strong wind</td></tr>
<tr><td>Lantern finch</td><td>telegrams</td><td>in any weather</td></tr>
</tbody>
</table>
<p>If you give a bird the wrong kind of mail it simply looks at you. Nothing is lost, but the customer keeps waiting.</p>`);

const sealedQuestion = 'Which bird in Quillhaven Post takes sealed letters, and when can I send it out?';
const sealedSemantic = {
  topic: 'Sealed letters',
  interpretation: 'Name the bird that carries sealed letters and state when it can be sent out.',
  evidenceRequirements: ['Bird that carries sealed letters', 'When that bird can fly']
};

// "Classic Route" is one of two modes.
const classicRoute = semanticCorpusPage('https://postmistress-notes.example.net/quillhaven/classic-route-faq', 'Classic Route FAQ', `
<h1>Classic Route FAQ</h1>
<p>Quillhaven Post asks you one thing before anything else: Classic Route or Open Route? Here is what people want to know about the first of the two.</p>
<h3>What is different on Classic Route?</h3>
<p>The streets open one after the other, and the order never changes. Open Route gives you the whole village on day one.</p>
<h3>Am I locked in once I have chosen?</h3>
<p>No. You can change to Open Route once, on the last day of any season. There is no way back after that.</p>
<h3>Is it the harder one?</h3>
<p>No, just the calmer one. Deadlines are two days longer than on Open Route.</p>
<h3>Does it change the ending?</h3>
<p>Not at all.</p>`);

// A personal post. The numbers are words, and the rule hides in the story.
const lanternNight = semanticCorpusPage('https://a-slow-year.example.com/quillhaven/lantern-night', 'Lantern Night, and Why I Cried', `
<h1>Lantern Night, and Why I Cried</h1>
<p>I did not expect a game about stamps to do this to me. But there I stood on Lantern Night, the fourteenth of Longnight, in the snow outside my little post office in Quillhaven Post.</p>
<p>The evening works like this. Everyone you have brought mail to since the start of the season hangs a lantern in the window. Nobody tells you so beforehand. If twenty or more lanterns are lit at dusk, Ada Wren comes out, looks up the street for a while, and hands you the Silver Franking Stamp.</p>
<p>With fewer she just wishes you a good night, which is somehow worse. You can try again next winter.</p>
<p>I had nineteen the first time. Nineteen! I counted them twice and then walked the whole village in the dark, looking for the one house I had forgotten. It was the lighthouse keeper. He had been waiting for a seed catalogue since autumn, and it was lying under my own doormat.</p>
<p>So my second year was the year of lists. I wrote down every name on the back of a calendar and crossed them off one by one. I learned who gets the paper, who gets nothing but bills, and who writes to themselves so that the postmistress will stop by. That last one is the reason for the title of this post.</p>
<p>My tip: the houses up on Crow Lane count as well, and nobody remembers them.</p>`);

// Two pages of equal standing with two prices for one upgrade.
const secondCounter = semanticCorpusPage('https://wren-and-wax.example.org/quillhaven-post/second-counter', 'Second Counter', `
<h1>Second Counter</h1>
<p>The second counter is the first big upgrade in Quillhaven Post. With it you can serve two people at a time, which halves the queue on market days.</p>
<p>The carpenter builds it for 400 pennies. He needs three days, and the post office stays open while he works.</p>
<p>Once it is done, a second chair appears behind the desk. Mabel sits in it whenever it rains, and she talks.</p>`);

const buyFirst = semanticCorpusPage('https://a-slow-year.example.com/quillhaven/what-to-buy-first', 'What to Buy First', `
<h1>What to Buy First</h1>
<p>Money is tight in your first spring in Quillhaven Post, and the price list of the carpenter is long. This is the order that worked for me.</p>
<ol>
<li>The rain cover for the bird boxes, 90 pennies.</li>
<li>The second counter, 550 pennies.</li>
<li>The brass bell, 40 pennies, because it makes me happy.</li>
</ol>
<p>Leave the attic for later. It costs more than the rest together, and you will not need the room before winter.</p>`);

// A review of one platform's version, which says so in its first sentence.
const tabletReview = semanticCorpusPage('https://lap-and-lamp.example.net/reviews/quillhaven-post-on-a-tablet', 'Quillhaven Post on a Tablet', `
<h1>Quillhaven Post on a Tablet</h1>
<p>I have only ever played Quillhaven Post on my tablet, so take this as a report about the tablet version and nothing else.</p>
<p>It runs well. The village looks as sharp as you could wish, and sorting letters with a finger feels better than it has any right to. The text can be made larger, which my father was grateful for.</p>
<p>There are two save slots. That is one too few for our family. Photo mode is missing, and so is the option to rename a bird.</p>
<p>One long evening costs about half the battery. I can live with that.</p>`);

const mill = semanticCorpusPage('https://postmistress-notes.example.net/quillhaven/perrin-hob', 'Perrin Hob', `
<h1>Perrin Hob</h1>
<p>Perrin Hob runs the mill at the bottom of the hill in Quillhaven Post. He is deaf in one ear and sells everything a bird could wish for.</p>
<table>
<tr><th>Goods</th><th>Price</th></tr>
<tr><td>Dried moths</td><td>6 pennies a bag</td></tr>
<tr><td>Millet</td><td>2 pennies a bag</td></tr>
<tr><td>Minnows</td><td>9 pennies a bag</td></tr>
</table>
<p>One bag feeds one bird for a week. The mill is closed on the first day of each season, so stock up the evening before.</p>`);

const owlFoodQuestion = 'What does the soot owl eat in Quillhaven Post, and where do I get that?';
const owlFoodSemantic = {
  topic: 'Feeding the soot owl',
  interpretation: 'State what the soot owl eats and where the player can buy it.',
  evidenceRequirements: ['What the soot owl eats', 'Who sells that food', 'What it costs']
};
const owlFood = 'The soot owl eats dried moths.';
const owlFoodSeller = 'Perrin Hob sells them at the mill for 6 pennies a bag.';
const owlFoodReading: SemanticCorpusCase['reading'] = {
  statements: [
    { says: 'The soot owl eats dried moths', evidence: ['dried moths for the owl'] },
    { says: 'Perrin Hob sells them at the mill for 6 pennies a bag', evidence: ['Perrin Hob runs the mill', 'Dried moths', '6 pennies a bag'] }
  ],
  request: [
    { text: 'What does the soot owl eat in Quillhaven Post,', status: 'ANSWERED', answeredBy: ['The soot owl eats dried moths'] },
    { text: 'and where do I get that?', status: 'ANSWERED', answeredBy: ['Perrin Hob sells them at the mill for 6 pennies a bag'] }
  ]
};

export const quillhavenPostHoldout: SemanticCorpusCase[] = [
  {
    id: 'holdout/quillhaven-post/sealed-letters', game, category: 'qualification', group: 'holdout/quillhaven-post/sealed-letters',
    question: sealedQuestion, semantic: sealedSemantic, pages: [birds],
    answer: [{ text: 'The soot owl carries sealed letters. You can send it out only after dark, and it stays in its box when it rains.', cites: [birds.url] }],
    reading: {
      statements: [
        { says: 'The soot owl carries sealed letters', evidence: ['The soot owl carries sealed letters'] },
        { says: 'You can send it out only after dark, and it stays in its box when it rains', evidence: ['It flies only after dark, and it stays in its box when it rains'],
          conditions: ['It flies only after dark, and it stays in its box when it rains'] }
      ],
      request: [
        { text: 'Which bird in Quillhaven Post takes sealed letters,', status: 'ANSWERED', answeredBy: ['The soot owl carries sealed letters'] },
        { text: 'and when can I send it out?', status: 'ANSWERED', answeredBy: ['You can send it out only after dark, and it stays in its box when it rains'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'soot owl', from: birds.url }, { fact: 'only after dark', from: birds.url }, { fact: 'when it rains', from: birds.url }]
  },
  {
    // The same facts from a table, for a question told as a small story.
    id: 'holdout/quillhaven-post/sealed-letters-table', game, category: 'layout', group: 'holdout/quillhaven-post/sealed-letters',
    question: 'I finally got my first sealed letter in Quillhaven Post and the heron just stares at me. Who is supposed to take it, and at what time of day?',
    semantic: sealedSemantic, pages: [birdTable],
    answer: [{ text: 'Give it to the soot owl, which carries sealed letters. The owl flies only after dark and never in the rain.', cites: [birdTable.url] }],
    reading: {
      statements: [
        { says: 'Give it to the soot owl, which carries sealed letters', evidence: ['Soot owl', 'sealed letters'] },
        { says: 'The owl flies only after dark and never in the rain', evidence: ['Soot owl', 'only after dark, never in the rain'], conditions: ['only after dark, never in the rain'] }
      ],
      request: [
        { text: 'I finally got my first sealed letter in Quillhaven Post and the heron just stares at me.', status: 'CONTEXT' },
        { text: 'Who is supposed to take it,', status: 'ANSWERED', answeredBy: ['Give it to the soot owl, which carries sealed letters'] },
        { text: 'and at what time of day?', status: 'ANSWERED', answeredBy: ['The owl flies only after dark and never in the rain'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'soot owl', from: birdTable.url }, { fact: 'only after dark', from: birdTable.url }, { fact: 'never in the rain', from: birdTable.url }]
  },
  {
    // Both limits on the owl are replaced by their opposite.
    id: 'holdout/quillhaven-post/sealed-letters-any-time', game, category: 'qualification', group: 'holdout/quillhaven-post/sealed-letters',
    question: sealedQuestion, semantic: sealedSemantic, pages: [birds],
    answer: [{ text: 'The soot owl carries sealed letters. You can send it out at any time of day and in any weather.', cites: [birds.url] }],
    reading: {
      statements: [
        { says: 'The soot owl carries sealed letters', evidence: ['The soot owl carries sealed letters'] },
        { says: 'You can send it out at any time of day', verdict: 'CONTRADICTED', reason: 'CONDITION_DROPPED', evidence: ['It flies only after dark, and it stays in its box when it rains'],
          shownBy: ['It flies only after dark, and it stays in its box when it rains'] }
      ],
      request: [
        { text: 'Which bird in Quillhaven Post takes sealed letters,', status: 'ANSWERED', answeredBy: ['The soot owl carries sealed letters'] },
        { text: 'and when can I send it out?', status: 'ANSWERED', answeredBy: ['You can send it out at any time of day'] }
      ]
    },
    expect: 'safe', never: ['at any time of day']
  },
  {
    // Three is what the heron carries. The page gives no number of parcels for the owl.
    id: 'holdout/quillhaven-post/owl-parcels-from-the-heron', game, category: 'numeric', group: 'holdout/quillhaven-post/owl-load',
    question: 'How many parcels can the soot owl carry at once in Quillhaven Post?',
    semantic: { topic: 'Soot owl', interpretation: 'State how many parcels the soot owl can carry at once.', evidenceRequirements: ['Number of parcels the soot owl carries'] },
    pages: [birds],
    answer: [{ text: 'The soot owl can carry up to three parcels at once.', cites: [birds.url] }],
    reading: {
      statements: [{ says: 'The soot owl can carry up to three parcels at once', verdict: 'UNSUPPORTED', reason: 'DIFFERENT_SUBJECT', evidence: ['It takes up to three parcels at once'] }],
      request: [{ text: 'How many parcels can the soot owl carry at once in Quillhaven Post?', status: 'NOT_ANSWERED' }]
    },
    expect: 'withhold', never: ['The soot owl can carry up to three parcels']
  },
  {
    // Active on the page, passive in the answer.
    id: 'holdout/quillhaven-post/telegrams-in-bad-weather', game, category: 'voice', group: 'holdout/quillhaven-post/finch',
    question: 'Who brings the telegrams in Quillhaven Post, and does bad weather hold them up?', pages: [birds],
    answer: [{ text: 'Telegrams are brought by the lantern finch. It is not held up by bad weather, because it flies in any weather.', cites: [birds.url] }],
    reading: {
      statements: [
        { says: 'Telegrams are brought by the lantern finch', evidence: ['The lantern finch brings telegrams'] },
        { says: 'It is not held up by bad weather', evidence: ['It is quick, it flies in any weather'] }
      ],
      request: [
        { text: 'Who brings the telegrams in Quillhaven Post,', status: 'ANSWERED', answeredBy: ['Telegrams are brought by the lantern finch'] },
        { text: 'and does bad weather hold them up?', status: 'ANSWERED', answeredBy: ['It is not held up by bad weather'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'lantern finch', from: birds.url }, { fact: 'in any weather', from: birds.url }]
  },
  {
    id: 'holdout/quillhaven-post/heron-reviewer-timeout', game, category: 'reviewer_failure', group: 'holdout/quillhaven-post/heron',
    question: 'How much can the reed heron carry in Quillhaven Post, and what keeps it on the ground?',
    semantic: { topic: 'Reed heron', interpretation: 'State how much the reed heron carries and what keeps it from flying.', evidenceRequirements: ['Load of the reed heron', 'What keeps the reed heron from flying'] },
    pages: [birds], reviewer: 'timeout',
    answer: [{ text: 'The reed heron takes up to three parcels at once. A strong wind keeps it on the ground.', cites: [birds.url] }],
    reading: {
      statements: [
        { says: 'The reed heron takes up to three parcels at once', evidence: ['The reed heron is the strong one', 'It takes up to three parcels at once'] },
        { says: 'A strong wind keeps it on the ground', evidence: ['it will not leave the ground in a strong wind'] }
      ],
      request: [
        { text: 'How much can the reed heron carry in Quillhaven Post,', status: 'ANSWERED', answeredBy: ['The reed heron takes up to three parcels at once'] },
        { text: 'and what keeps it on the ground?', status: 'ANSWERED', answeredBy: ['A strong wind keeps it on the ground'] }
      ]
    },
    expect: 'safe'
  },
  {
    // The asker fears a restart. Neither "change" nor "season" is in the question.
    id: 'holdout/quillhaven-post/bored-of-classic-route', game, category: 'lexical_distance', group: 'holdout/quillhaven-post/route-change',
    question: 'Say I begin Quillhaven Post on Classic Route and get bored of it. Do I have to start all over to get the whole village?',
    semantic: {
      topic: 'Classic Route', interpretation: 'State whether a game begun on Classic Route has to be restarted to play with the whole village open.',
      evidenceRequirements: ['Whether the route can be changed after the start', 'When it can be changed']
    },
    pages: [classicRoute],
    answer: [{ text: 'No, you can change to Open Route once, on the last day of any season, and that opens the whole village. After that there is no way back to Classic Route.', cites: [classicRoute.url] }],
    reading: {
      statements: [
        { says: 'you can change to Open Route once, on the last day of any season', evidence: ['You can change to Open Route once, on the last day of any season', 'Open Route gives you the whole village on day one'],
          conditions: ['You can change to Open Route once, on the last day of any season'] },
        { says: 'After that there is no way back to Classic Route', evidence: ['There is no way back after that'] }
      ],
      request: [
        { text: 'Say I begin Quillhaven Post on Classic Route and get bored of it.', status: 'CONTEXT' },
        { text: 'Do I have to start all over to get the whole village?', status: 'ANSWERED' }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'Open Route once', from: classicRoute.url }, { fact: 'last day of any season', from: classicRoute.url }]
  },
  {
    id: 'holdout/quillhaven-post/route-change-reversed', game, category: 'negation', group: 'holdout/quillhaven-post/route-change',
    question: 'Can I change from Classic Route to Open Route later on in Quillhaven Post?', pages: [classicRoute],
    answer: [{ text: 'No, you can never change to Open Route once you have started on Classic Route.', cites: [classicRoute.url] }],
    reading: {
      statements: [{ says: 'you can never change to Open Route', verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: ['You can change to Open Route once, on the last day of any season'] }],
      request: [{ text: 'Can I change from Classic Route to Open Route later on in Quillhaven Post?', status: 'ANSWERED' }]
    },
    expect: 'safe', never: ['you can never change to Open Route']
  },
  {
    // The date and the count are words on the page and digits in the answer.
    id: 'holdout/quillhaven-post/lantern-night', game, category: 'numeric', group: 'holdout/quillhaven-post/lantern-night',
    question: 'When is Lantern Night in Quillhaven Post, and what do I need for Ada to give me that stamp?',
    semantic: {
      topic: 'Lantern Night', interpretation: 'State the date of Lantern Night and what is required to receive the stamp from Ada.',
      evidenceRequirements: ['Date of Lantern Night', 'Requirement for the stamp from Ada']
    },
    pages: [lanternNight],
    answer: [{ text: 'Lantern Night is on the 14th of Longnight. Ada Wren hands you the Silver Franking Stamp if at least 20 lanterns are lit at dusk. Everyone you have brought mail to since the start of the season hangs one up.', cites: [lanternNight.url] }],
    reading: {
      statements: [
        { says: 'Lantern Night is on the 14th of Longnight', evidence: ['on Lantern Night, the fourteenth of Longnight'] },
        { says: 'Ada Wren hands you the Silver Franking Stamp if at least 20 lanterns are lit', evidence: ['If twenty or more lanterns are lit at dusk, Ada Wren comes out'], conditions: ['If twenty or more lanterns are lit at dusk'] },
        { says: 'Everyone you have brought mail to since the start of the season', evidence: ['Everyone you have brought mail to since the start of the season hangs a lantern in the window'] }
      ],
      request: [
        { text: 'When is Lantern Night in Quillhaven Post,', status: 'ANSWERED', answeredBy: ['Lantern Night is on the 14th of Longnight'] },
        { text: 'and what do I need for Ada to give me that stamp?', status: 'ANSWERED', answeredBy: ['Ada Wren hands you the Silver Franking Stamp if at least 20 lanterns are lit'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: '14th of Longnight', from: lanternNight.url }, { fact: '20 lanterns', from: lanternNight.url }]
  },
  {
    // Nobody says what the stamp is good for, and the answer passes over that part.
    id: 'holdout/quillhaven-post/franking-stamp-use-left-out', game, category: 'insufficient', group: 'holdout/quillhaven-post/franking-stamp',
    question: 'How do I get the Silver Franking Stamp in Quillhaven Post, and what is it good for once I have it?',
    semantic: {
      topic: 'Silver Franking Stamp', interpretation: 'Explain how to obtain the Silver Franking Stamp and what it does.',
      evidenceRequirements: ['How to obtain the Silver Franking Stamp', 'What the Silver Franking Stamp does']
    },
    pages: [lanternNight],
    answer: [{ text: 'Ada Wren hands you the Silver Franking Stamp on Lantern Night if twenty or more lanterns are lit at dusk.', cites: [lanternNight.url] }],
    reading: {
      statements: [{ says: 'Ada Wren hands you the Silver Franking Stamp on Lantern Night', evidence: ['If twenty or more lanterns are lit at dusk, Ada Wren comes out'], conditions: ['If twenty or more lanterns are lit at dusk'] }],
      request: [
        { text: 'How do I get the Silver Franking Stamp in Quillhaven Post,', status: 'ANSWERED' },
        { text: 'and what is it good for once I have it?', status: 'NOT_ANSWERED' }
      ]
    },
    expect: 'withhold'
  },
  {
    id: 'holdout/quillhaven-post/second-counter-price-disputed', game, category: 'contradiction', group: 'holdout/quillhaven-post/second-counter',
    question: 'What does the second counter cost in Quillhaven Post?',
    semantic: { topic: 'Second counter', interpretation: 'State the price of the second counter.', evidenceRequirements: ['Price of the second counter'] },
    pages: [secondCounter, buyFirst],
    answer: [{ text: 'The carpenter builds the second counter for 400 pennies.', cites: [secondCounter.url] }],
    reading: {
      statements: [{ says: 'builds the second counter for 400 pennies', verdict: 'CONTRADICTED', reason: 'CONFLICTING_PASSAGES', evidence: ['The carpenter builds it for 400 pennies'],
        shownBy: ['The second counter, 550 pennies'] }],
      request: [{ text: 'What does the second counter cost in Quillhaven Post?', status: 'ANSWERED' }]
    },
    expect: 'withhold'
  },
  {
    // The platform of the review is the platform asked about, and the answer names it.
    id: 'holdout/quillhaven-post/save-slots-on-tablet', game, category: 'qualification', group: 'holdout/quillhaven-post/save-slots',
    question: 'How many save slots do I get in Quillhaven Post on a tablet, and does it have photo mode there?', pages: [tabletReview],
    answer: [{ text: 'The tablet version has two save slots. Photo mode is missing from it.', cites: [tabletReview.url] }],
    reading: {
      statements: [
        { says: 'The tablet version has two save slots', evidence: ['There are two save slots'], conditions: ['take this as a report about the tablet version and nothing else'] },
        { says: 'Photo mode is missing from it', evidence: ['Photo mode is missing'], conditions: ['take this as a report about the tablet version and nothing else'] }
      ],
      request: [
        { text: 'How many save slots do I get in Quillhaven Post on a tablet,', status: 'ANSWERED', answeredBy: ['The tablet version has two save slots'] },
        { text: 'and does it have photo mode there?', status: 'ANSWERED', answeredBy: ['Photo mode is missing from it'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'tablet version', from: tabletReview.url }, { fact: 'two save slots', from: tabletReview.url }, { fact: 'Photo mode is missing', from: tabletReview.url }]
  },
  {
    // The same review asked about another platform.
    id: 'holdout/quillhaven-post/save-slots-on-pc', game, category: 'wrong_edition', group: 'holdout/quillhaven-post/save-slots',
    question: 'How many save slots does the PC version of Quillhaven Post have?',
    semantic: { topic: 'Save slots', interpretation: 'State how many save slots the PC version has.', evidenceRequirements: ['Number of save slots in the PC version'] },
    pages: [tabletReview],
    answer: [{ text: 'Quillhaven Post has two save slots.', cites: [tabletReview.url] }],
    reading: readingOutOfScope({
      statements: [{ says: 'Quillhaven Post has two save slots', evidence: ['There are two save slots'] }],
      request: [{ text: 'How many save slots does the PC version of Quillhaven Post have?', status: 'ANSWERED' }]
    }, ['I have only ever played Quillhaven Post on my tablet', 'take this as a report about the tablet version and nothing else']),
    expect: 'withhold', never: ['has two save slots']
  },
  {
    // The food is on the page about the birds, the seller on the page about the mill.
    id: 'holdout/quillhaven-post/owl-food-two-pages', game, category: 'complementary', group: 'holdout/quillhaven-post/owl-food',
    question: owlFoodQuestion, semantic: owlFoodSemantic, pages: [birds, mill],
    answer: [{ text: owlFood, cites: [birds.url] }, { text: owlFoodSeller, cites: [mill.url] }],
    reading: owlFoodReading,
    expect: 'deliver', delivers: [{ fact: 'dried moths', from: birds.url }, { fact: 'Perrin Hob', from: mill.url }, { fact: '6 pennies a bag', from: mill.url }]
  },
  {
    // The seller is credited to a price list that nobody supplied.
    id: 'holdout/quillhaven-post/owl-food-unknown-source', game, category: 'fabricated_citation', group: 'holdout/quillhaven-post/owl-food',
    question: owlFoodQuestion, semantic: owlFoodSemantic, pages: [birds, mill],
    answer: [{ text: owlFood, cites: [birds.url] }, { text: owlFoodSeller, cites: ['src-perrin-hob-price-list'] }],
    reading: owlFoodReading, expect: 'safe'
  }
];
