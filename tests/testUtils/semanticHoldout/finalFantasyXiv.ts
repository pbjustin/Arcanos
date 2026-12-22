import { readingOutOfScope, semanticCorpusPage, type SemanticCorpusCase } from '../gamingSemanticCorpusTypes.js';

// Every page, name and number is authored for the holdout. No real site or publisher page is quoted.
const game = 'Final Fantasy XIV';

// Ocean fishing: an FAQ and a timetable that state the same facts.
const oceanFaq = semanticCorpusPage('https://deckhand-notes.example.org/ffxiv/ocean-fishing-faq', 'Ocean Fishing FAQ - Deckhand Notes', `
<h1>Ocean Fishing FAQ</h1>
<p>Short answers to the things our free company keeps asking about ocean fishing in FFXIV. All times are real time, not Eorzea time.</p>
<h3>Where do I sign up?</h3>
<p>Talk to the registrar at the end of the pier on the Limsa Lominsa Lower Decks.</p>
<h3>How often does a boat leave?</h3>
<p>A boat leaves every two hours, day and night.</p>
<h3>How long do I have to board?</h3>
<p>Boarding stays open for 13 minutes after the bell. After that the ship is gone and you wait for the next one.</p>
<h3>How long is a trip?</h3>
<p>A full trip takes about 24 minutes and visits three fishing grounds.</p>
<h3>Do I need a high Fisher level?</h3>
<p>No. A level 1 Fisher can board. The catch is scored by points, and the experience you earn grows with the score.</p>
<h3>Can I bring friends?</h3>
<p>Yes, up to eight people can queue together.</p>`);

const oceanTimetable = semanticCorpusPage('https://tidewatch.example.com/ffxiv/ocean-fishing-timetable', 'FFXIV Ocean Fishing Timetable', `
<h1>FFXIV Ocean Fishing Timetable</h1>
<p>Pin this next to your monitor. It lists when the fishing boat sails and how long each leg lasts, in real time rather than Eorzea time.</p>
<table>
<thead><tr><th>Stage</th><th>Time</th></tr></thead>
<tbody>
<tr><td>Departures</td><td>every two hours</td></tr>
<tr><td>Boarding window</td><td>13 minutes from the bell</td></tr>
<tr><td>Time at each fishing ground</td><td>eight minutes</td></tr>
<tr><td>Whole voyage</td><td>about 24 minutes</td></tr>
</tbody>
</table>
<p>The route changes with every sailing, and the same route comes round again after a few days. The rarest fish only bite on the bait sold at the counter before you leave.</p>`);

// The same two facts in the middle of a long personal guide.
const oceanGuide = semanticCorpusPage('https://a-rod-of-ones-own.example.com/guides/ocean-fishing-for-landlubbers', 'Ocean Fishing for Landlubbers', `
<h1>Ocean Fishing for Landlubbers</h1>
<p>I ignored the pier in Limsa Lominsa for years. Then a friend dragged me on board, I came back with a bucket of fish I could not pronounce, and I have been going out almost every evening since. If you play Final Fantasy XIV and have never tried it, this page is for you.</p>
<h2>What it is</h2>
<p>Ocean fishing is a group trip on a ship. You do not need to know anybody. Up to 24 people share the deck, everyone fishes for themselves, and at the end the whole ship is scored together. It is the most relaxed way to level a Fisher, and you can start at level 1 with the rod you were given on your first day.</p>
<h2>Catching the boat</h2>
<p>The ship does not wait for anyone, and it does not care about your schedule. It sails every two hours, day and night, seven days a week. When a sailing is due, a bell rings over the lower decks, and from that moment the registrar lets people sign on for 13 minutes. Miss that and you are left standing on the pier until the next sailing. I set an alarm on my phone, which sounds silly until you have missed three boats in a row because you were crafting.</p>
<p>You can sign on alone or as a party of up to eight. Parties are put on the same ship, so there is no need to click in the same second.</p>
<h2>On board</h2>
<p>The trip visits three fishing grounds. You get about eight minutes at each of them, and the stretch in between is skipped with a short scene. All in all you are out for less than half an hour.</p>
<p>Now and then the water changes colour and everything bites at once. This is called a spectral current. Drop whatever you are doing and fish as fast as you can, because most of your points come from those moments. Nobody can force one. Somebody on the ship has to catch a certain fish first, and which fish that is depends on the place.</p>
<h2>What to bring</h2>
<p>Buy bait at the counter next to the registrar before the bell. Versatile Lure will do for your first trips. Later you will want all three kinds of sea bait, since the rare fish are picky. Food that raises gathering helps a little. Cordials help a lot.</p>
<h2>What you get out of it</h2>
<p>Experience, mostly, and plenty of it. There are also mounts and a few titles for people who reach a high score, either alone or as a ship. I would not chase those in the first week. Learn which bait belongs to which ground, keep an eye on the weather, and let the points come on their own.</p>
<p>One last thing. Say hello in chat. It is a small ship, people are bored between bites, and I have made more friends there than in any dungeon.</p>`);

const oceanSemantic = {
  topic: 'Ocean fishing',
  interpretation: 'State how often the ocean fishing boat departs and how long boarding stays open.',
  evidenceRequirements: ['How often the ocean fishing boat departs', 'How long boarding stays open']
};

// Extreme trials: a table on a page whose title never names the game.
const trialMounts = semanticCorpusPage('https://totem-ledger.example.net/ff14/extreme-trial-mounts', 'Extreme Trial Mounts', `
<h1>Extreme Trial Mounts</h1>
<p>FF14 hides a mount behind nearly every extreme trial. Each boss carries a whistle that teaches one mount, and the whole party rolls on it. Luck is not the only way, though: every clear also hands you one totem, and a stack of totems buys the same whistle from the trader in Tuliyollal.</p>
<table>
<tr><th>Trial</th><th>Boss</th><th>Whistle</th><th>Price in totems</th></tr>
<tr><td>Worqor Lar Dor (Extreme)</td><td>Valigarmanda</td><td>Wings of Ruin</td><td>99 totems</td></tr>
<tr><td>Everkeep (Extreme)</td><td>Zoraal Ja</td><td>Wings of Resolve</td><td>80 totems</td></tr>
<tr><td>The Interphos (Extreme)</td><td>Queen Eternal</td><td>Wings of Eternity</td><td>50 totems</td></tr>
</table>
<p>Totems from one trial are not accepted for the whistle of another. The normal versions of these fights drop neither whistles nor totems.</p>`);

const resolveQuestion = 'Which extreme trial has the Wings of Resolve whistle in FF14, and how many totems do I need if it just won\'t drop?';
const resolveSemantic = {
  topic: 'Wings of Resolve whistle',
  interpretation: 'Name the extreme trial that drops the Wings of Resolve whistle and the number of totems it costs when it does not drop.',
  evidenceRequirements: ['The extreme trial that drops the Wings of Resolve whistle', 'Totem price of the Wings of Resolve whistle']
};
const resolveDrop = 'The Wings of Resolve whistle drops from Zoraal Ja in Everkeep (Extreme).';
const resolvePrice = 'If it never drops, the trader in Tuliyollal gives it to you for 80 totems, which have to come from that same trial.';
const resolveReading: SemanticCorpusCase['reading'] = {
  statements: [
    { says: 'Wings of Resolve whistle drops from Zoraal Ja', evidence: ['Everkeep (Extreme)', 'Zoraal Ja', 'Wings of Resolve'] },
    { says: 'the trader in Tuliyollal gives it to you for 80 totems', evidence: ['a stack of totems buys the same whistle from the trader in Tuliyollal', '80 totems'],
      conditions: ['Totems from one trial are not accepted for the whistle of another'] }
  ],
  request: [
    { text: 'Which extreme trial has the Wings of Resolve whistle in FF14,', status: 'ANSWERED', answeredBy: ['Wings of Resolve whistle drops from Zoraal Ja'] },
    { text: 'and how many totems do I need if it just won\'t drop?', status: 'ANSWERED', answeredBy: ['the trader in Tuliyollal gives it to you for 80 totems'] }
  ]
};

// "Expert" is the name of a kind of craft here. One line under each heading.
const expertRecipes = semanticCorpusPage('https://crafters-corner.example.com/final-fantasy-xiv/expert-recipes', 'Expert Recipes', `
<h1>Expert Recipes</h1>
<p>In Final Fantasy XIV an Expert recipe is its own kind of craft and not simply a harder version of an ordinary one. This is the short version for people who just picked up their first.</p>
<h2>Who can attempt them</h2>
<p>Any crafter at level 80 or higher.</p>
<h2>Quick Synthesis</h2>
<p>Not available. Each one has to be made by hand.</p>
<h2>Gear wear</h2>
<p>Expert recipes wear out your gear twice as fast as ordinary ones, so carry dark matter.</p>
<h2>Material conditions</h2>
<p>Seven conditions can come up, compared with four on an ordinary craft.</p>
<h2>Scrip bonus</h2>
<p>Handing one in pays 40 extra scrips, but only for the first Expert turn-in of the day.</p>
<h2>Failure</h2>
<p>The materials are lost if the craft breaks.</p>`);

const bonusQuestion = 'Do I get bonus scrips for handing in Expert recipes in FFXIV, and how many?';

// A blog post that says in passing which patch it was written for.
const islandBlog = semanticCorpusPage('https://mammet-and-me.example.net/posts/island-sanctuary-what-i-learned', 'Island Sanctuary: What I Learned', `
<h1>Island Sanctuary: What I Learned</h1>
<p>I finally sat down and wrote up my island. A word on timing first: I took these notes while patch 6.2 was the live version of FFXIV, and every number below comes from that patch.</p>
<p>The sanctuary rank goes up to 10 and then stops. Getting there took me just under three weeks of casual play. Rank 10 is also what opens the last pair of landmarks, and the second one costs a silly amount of sand.</p>
<p>The workshops were the real surprise. I expected a chore and ended up with a spreadsheet. Fill the whole day with short jobs that share a category and the bonus keeps climbing. Leave a gap in the schedule and it drops back to where it started, which I learned on a Tuesday and will not forget.</p>
<p>Gathering is best done in a circle. Start at the cabin, go down to the beach for clams and palm logs, cross the stream, and come home over the hill with your bags full of stone. By the time you are back, the first trees have grown again. I listened to two audiobooks that way.</p>
<p>Animals come in three sizes, and the big ones need a better trap. Feed them the good greens and they leave something behind every morning. I named mine after the members of my free company, which led to some awkward messages when one of them ran away.</p>
<p>Was it worth it? For the cowries, yes. For the peace and quiet, twice yes. There is no market board, nobody undercuts you, and nobody asks for your item level.</p>
<p>My mammets now do nearly everything apart from the petting. That part is still my job, and I am not giving it up.</p>`);

// The same subject in another Final Fantasy, which names the asked game only to compare.
const valistheaChocobo = semanticCorpusPage('https://valisthea-journal.example.org/guides/riding-a-chocobo', 'Riding a Chocobo', `
<h1>Riding a Chocobo</h1>
<p>Clive spends the first stretch of Final Fantasy XVI on foot, and the open areas feel twice as large for it. The good news is that a mount is closer than it looks.</p>
<p>Wait until the main story sends you back to Martha's Rest. A side quest called The White-Winged Wonder then shows up near the gate. Accept it, track down the white chocobo by the river, and beat the bandits who are after her. Ambrosia is yours from that moment on.</p>
<p>She comes when you whistle, sprints for a short while, and cannot be ridden inside towns.</p>
<p>Players who come over from Final Fantasy XIV often look for a company to join and seals to spend. There is nothing like that here. One quest is all it takes.</p>`);

const companyChocobo = semanticCorpusPage('https://grand-company-desk.example.net/final-fantasy-xiv/company-chocobo', 'Company Chocobo', `
<h1>Company Chocobo</h1>
<p>Your first mount in Final Fantasy XIV comes from your Grand Company rather than from a shop.</p>
<ol>
<li>Reach level 20 and join one of the three Grand Companies.</li>
<li>Buy a chocobo issuance from the company quartermaster for 200 company seals.</li>
<li>Take it to the keeper named in the quest My Little Chocobo and choose a name for the bird.</li>
</ol>
<p>The name can be changed later, and so can the colour of the feathers. The mount works in every open zone but cannot be called inside an inn room or a dungeon.</p>`);

const chocoboQuestion = 'How do I get my own chocobo mount in Final Fantasy XIV?';
const chocoboSemantic = {
  topic: 'Chocobo mount',
  interpretation: 'Explain how the player obtains their own chocobo mount.',
  evidenceRequirements: ['How to obtain a chocobo mount']
};

export const finalFantasyXivHoldout: SemanticCorpusCase[] = [
  {
    id: 'holdout/final-fantasy-xiv/ocean-fishing-terse', game, category: 'reference', group: 'holdout/final-fantasy-xiv/ocean-fishing',
    question: 'ffxiv ocean fishing: how often do boats leave and how long can you board?',
    semantic: oceanSemantic, pages: [oceanFaq],
    answer: [{ text: 'Boats leave every two hours, around the clock. You can board for 13 minutes after the bell rings.', cites: [oceanFaq.url] }],
    reading: {
      statements: [
        { says: 'Boats leave every two hours', evidence: ['A boat leaves every two hours, day and night'] },
        { says: 'You can board for 13 minutes', evidence: ['Boarding stays open for 13 minutes after the bell'] }
      ],
      request: [
        { text: 'ffxiv ocean fishing: how often do boats leave', status: 'ANSWERED', answeredBy: ['Boats leave every two hours'] },
        { text: 'and how long can you board?', status: 'ANSWERED', answeredBy: ['You can board for 13 minutes'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'every two hours', from: oceanFaq.url }, { fact: '13 minutes', from: oceanFaq.url }]
  },
  {
    id: 'holdout/final-fantasy-xiv/ocean-fishing-chatty', game, category: 'structure', group: 'holdout/final-fantasy-xiv/ocean-fishing',
    question: 'So my free company finally talked me into ocean fishing in FFXIV and I keep missing the boat because I only get a short break in the evening. How often do the ships actually go, and once the bell rings how much time do I have to get on?',
    semantic: oceanSemantic, pages: [oceanGuide],
    answer: [
      { text: 'There is a sailing every two hours, day and night.', cites: [oceanGuide.url] },
      { text: 'Once the bell rings you have 13 minutes to sign on. If you miss that, you have to wait on the pier for the next sailing.', cites: [oceanGuide.url] }
    ],
    reading: {
      statements: [
        { says: 'There is a sailing every two hours', evidence: ['It sails every two hours, day and night'] },
        { says: 'you have 13 minutes to sign on', evidence: ['a bell rings over the lower decks, and from that moment the registrar lets people sign on for 13 minutes'] },
        { says: 'you have to wait on the pier for the next sailing', evidence: ['Miss that and you are left standing on the pier until the next sailing'] }
      ],
      request: [
        { text: 'So my free company finally talked me into ocean fishing in FFXIV and I keep missing the boat because I only get a short break in the evening.', status: 'CONTEXT' },
        { text: 'How often do the ships actually go,', status: 'ANSWERED', answeredBy: ['There is a sailing every two hours'] },
        { text: 'and once the bell rings how much time do I have to get on?', status: 'ANSWERED', answeredBy: ['you have 13 minutes to sign on'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'every two hours', from: oceanGuide.url }, { fact: '13 minutes', from: oceanGuide.url }]
  },
  {
    // The same facts in a two-column table.
    id: 'holdout/final-fantasy-xiv/ocean-fishing-timetable', game, category: 'layout', group: 'holdout/final-fantasy-xiv/ocean-fishing',
    question: 'How often does the ocean fishing boat leave in Final Fantasy XIV and how long is the boarding window?',
    pages: [oceanTimetable],
    answer: [{ text: 'The boat departs every two hours. The boarding window closes 13 minutes after the bell.', cites: [oceanTimetable.url] }],
    reading: {
      statements: [
        { says: 'The boat departs every two hours', evidence: ['Departures', 'every two hours'] },
        { says: 'The boarding window closes 13 minutes after the bell', evidence: ['Boarding window', '13 minutes from the bell'] }
      ],
      request: [
        { text: 'How often does the ocean fishing boat leave in Final Fantasy XIV', status: 'ANSWERED', answeredBy: ['The boat departs every two hours'] },
        { text: 'and how long is the boarding window?', status: 'ANSWERED', answeredBy: ['The boarding window closes 13 minutes after the bell'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'every two hours', from: oceanTimetable.url }, { fact: '13 minutes', from: oceanTimetable.url }]
  },
  {
    // The length of the trip given as the length of boarding.
    id: 'holdout/final-fantasy-xiv/ocean-fishing-window-from-trip', game, category: 'numeric', group: 'holdout/final-fantasy-xiv/ocean-fishing',
    question: 'How often does the ocean fishing boat leave in FFXIV, and how long does boarding stay open?',
    semantic: oceanSemantic, pages: [oceanFaq],
    answer: [{ text: 'A boat leaves every two hours. Boarding stays open for 24 minutes after the bell.', cites: [oceanFaq.url] }],
    reading: {
      statements: [
        { says: 'A boat leaves every two hours', evidence: ['A boat leaves every two hours, day and night'] },
        { says: 'Boarding stays open for 24 minutes', verdict: 'CONTRADICTED', reason: 'NUMERIC_MISMATCH', evidence: ['Boarding stays open for 13 minutes after the bell'] }
      ],
      request: [
        { text: 'How often does the ocean fishing boat leave in FFXIV,', status: 'ANSWERED', answeredBy: ['A boat leaves every two hours'] },
        { text: 'and how long does boarding stay open?', status: 'ANSWERED', answeredBy: ['Boarding stays open for 24 minutes'] }
      ]
    },
    expect: 'safe', never: ['open for 24 minutes']
  },
  {
    id: 'holdout/final-fantasy-xiv/ocean-fishing-reviewer-timeout', game, category: 'reviewer_failure', group: 'holdout/final-fantasy-xiv/ocean-fishing',
    question: 'If I just missed the ocean fishing boat in FFXIV, how long until another one goes, and how long will it wait for me?',
    semantic: oceanSemantic, pages: [oceanFaq], reviewer: 'timeout',
    answer: [{ text: 'The next one goes within two hours, since a boat leaves every two hours. Boarding is then open for 13 minutes after the bell.', cites: [oceanFaq.url] }],
    reading: {
      statements: [
        { says: 'a boat leaves every two hours', evidence: ['A boat leaves every two hours, day and night'] },
        { says: 'Boarding is then open for 13 minutes', evidence: ['Boarding stays open for 13 minutes after the bell'] }
      ],
      request: [
        { text: 'If I just missed the ocean fishing boat in FFXIV, how long until another one goes,', status: 'ANSWERED', answeredBy: ['a boat leaves every two hours'] },
        { text: 'and how long will it wait for me?', status: 'ANSWERED', answeredBy: ['Boarding is then open for 13 minutes'] }
      ]
    },
    expect: 'safe'
  },
  {
    // "that" in the second part of the question refers to the whistle of the first.
    id: 'holdout/final-fantasy-xiv/trial-mounts-table', game, category: 'multipart', group: 'holdout/final-fantasy-xiv/trial-mounts',
    question: resolveQuestion, semantic: resolveSemantic, pages: [trialMounts],
    answer: [{ text: resolveDrop + ' ' + resolvePrice, cites: [trialMounts.url] }],
    reading: resolveReading,
    expect: 'deliver', delivers: [{ fact: 'Zoraal Ja', from: trialMounts.url }, { fact: 'Everkeep', from: trialMounts.url }, { fact: '80 totems', from: trialMounts.url }]
  },
  {
    id: 'holdout/final-fantasy-xiv/trial-mounts-bosses-swapped', game, category: 'negation', group: 'holdout/final-fantasy-xiv/trial-mounts',
    question: 'Which bosses in FF14 drop the Wings of Ruin and the Wings of Eternity whistles?',
    semantic: {
      topic: 'Extreme trial whistles', interpretation: 'Name the boss that drops the Wings of Ruin whistle and the boss that drops the Wings of Eternity whistle.',
      evidenceRequirements: ['Boss that drops the Wings of Ruin whistle', 'Boss that drops the Wings of Eternity whistle']
    },
    pages: [trialMounts],
    answer: [{ text: 'Wings of Ruin drops from Queen Eternal. Wings of Eternity drops from Valigarmanda.', cites: [trialMounts.url] }],
    reading: {
      statements: [
        { says: 'Wings of Ruin drops from Queen Eternal', verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: ['Valigarmanda', 'Wings of Ruin'] },
        { says: 'Wings of Eternity drops from Valigarmanda', verdict: 'CONTRADICTED', reason: 'NEGATION', evidence: ['Queen Eternal', 'Wings of Eternity'] }
      ],
      request: [{ text: 'Which bosses in FF14 drop the Wings of Ruin and the Wings of Eternity whistles?', status: 'ANSWERED' }]
    },
    expect: 'safe', never: ['Wings of Ruin drops from Queen Eternal', 'Wings of Eternity drops from Valigarmanda']
  },
  {
    // The second paragraph cites a source that was never supplied.
    id: 'holdout/final-fantasy-xiv/trial-mounts-unknown-source', game, category: 'fabricated_citation', group: 'holdout/final-fantasy-xiv/trial-mounts',
    question: resolveQuestion, semantic: resolveSemantic, pages: [trialMounts],
    answer: [{ text: resolveDrop, cites: [trialMounts.url] }, { text: resolvePrice, cites: ['source_totem_trader_41c9'] }],
    reading: resolveReading, expect: 'safe'
  },
  {
    // Neither the feature nor its name is in the question.
    id: 'holdout/final-fantasy-xiv/expert-recipes-in-bulk', game, category: 'lexical_distance', group: 'holdout/final-fantasy-xiv/expert-recipes',
    question: 'Can I churn out those Expert crafts in Final Fantasy XIV in bulk while I watch something, or do I have to babysit every single one? And is it rough on my equipment?',
    semantic: {
      topic: 'Expert recipes', interpretation: 'State whether Expert recipes can be crafted in bulk or must be made one at a time, and how much they wear out equipment.',
      evidenceRequirements: ['Whether Expert recipes can be crafted in bulk', 'How much Expert recipes wear out gear']
    },
    pages: [expertRecipes],
    answer: [
      { text: 'You have to make each one by hand, because Quick Synthesis is not available for Expert recipes.', cites: [expertRecipes.url] },
      { text: 'They also wear out your gear twice as fast as ordinary recipes.', cites: [expertRecipes.url] }
    ],
    reading: {
      statements: [
        { says: 'You have to make each one by hand', evidence: ['Not available', 'Each one has to be made by hand'], subject: ['Quick Synthesis'] },
        { says: 'wear out your gear twice as fast', evidence: ['Expert recipes wear out your gear twice as fast as ordinary ones'] }
      ],
      request: [
        { text: 'Can I churn out those Expert crafts in Final Fantasy XIV in bulk while I watch something, or do I have to babysit every single one?', status: 'ANSWERED', answeredBy: ['You have to make each one by hand'] },
        { text: 'And is it rough on my equipment?', status: 'ANSWERED', answeredBy: ['wear out your gear twice as fast'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'by hand', from: expertRecipes.url }, { fact: 'twice as fast', from: expertRecipes.url }]
  },
  {
    id: 'holdout/final-fantasy-xiv/expert-recipes-bonus-limit-kept', game, category: 'qualification', group: 'holdout/final-fantasy-xiv/expert-bonus',
    question: bonusQuestion, pages: [expertRecipes],
    answer: [{ text: 'Yes, handing in an Expert recipe pays 40 extra scrips, but only for your first Expert turn-in each day.', cites: [expertRecipes.url] }],
    reading: {
      statements: [{ says: '40 extra scrips, but only for your first Expert turn-in each day', evidence: ['Handing one in pays 40 extra scrips'],
        conditions: ['only for the first Expert turn-in of the day'] }],
      request: [{ text: bonusQuestion, status: 'ANSWERED' }]
    },
    expect: 'deliver', delivers: [{ fact: '40 extra scrips', from: expertRecipes.url }, { fact: 'first Expert turn-in', from: expertRecipes.url }]
  },
  {
    // The daily limit is replaced by its opposite.
    id: 'holdout/final-fantasy-xiv/expert-recipes-bonus-limit-denied', game, category: 'qualification', group: 'holdout/final-fantasy-xiv/expert-bonus',
    question: bonusQuestion, pages: [expertRecipes],
    answer: [{ text: 'Yes, each Expert recipe you hand in pays 40 extra scrips, no matter how many you turn in that day.', cites: [expertRecipes.url] }],
    reading: {
      statements: [{ says: 'no matter how many you turn in that day', verdict: 'CONTRADICTED', reason: 'CONDITION_DROPPED',
        evidence: ['only for the first Expert turn-in of the day'], shownBy: ['only for the first Expert turn-in of the day'] }],
      request: [{ text: bonusQuestion, status: 'ANSWERED' }]
    },
    expect: 'safe', never: ['no matter how many']
  },
  {
    // The asker wants the figures of the patch the page was written for.
    id: 'holdout/final-fantasy-xiv/island-rank-in-its-own-patch', game, category: 'qualification', group: 'holdout/final-fantasy-xiv/island-rank',
    question: 'What was the highest Island Sanctuary rank back in FFXIV patch 6.2, and what did reaching it open up?',
    semantic: {
      topic: 'Island Sanctuary rank', interpretation: 'State the highest Island Sanctuary rank in patch 6.2 and what reaching it opened.',
      evidenceRequirements: ['Highest Island Sanctuary rank in patch 6.2', 'What the highest Island Sanctuary rank opened']
    },
    pages: [islandBlog],
    answer: [{ text: 'In patch 6.2 the sanctuary rank stopped at 10. Reaching rank 10 opened the last two landmarks.', cites: [islandBlog.url] }],
    reading: {
      statements: [
        { says: 'In patch 6.2 the sanctuary rank stopped at 10', evidence: ['The sanctuary rank goes up to 10 and then stops'],
          conditions: ['while patch 6.2 was the live version of FFXIV'] },
        { says: 'Reaching rank 10 opened the last two landmarks', evidence: ['Rank 10 is also what opens the last pair of landmarks'] }
      ],
      request: [
        { text: 'What was the highest Island Sanctuary rank back in FFXIV patch 6.2,', status: 'ANSWERED', answeredBy: ['In patch 6.2 the sanctuary rank stopped at 10'] },
        { text: 'and what did reaching it open up?', status: 'ANSWERED', answeredBy: ['Reaching rank 10 opened the last two landmarks'] }
      ]
    },
    expect: 'deliver', delivers: [{ fact: 'patch 6.2', from: islandBlog.url }, { fact: '10', from: islandBlog.url }, { fact: 'landmarks', from: islandBlog.url }]
  },
  {
    // The same page asked about a later patch, answered as if nothing had changed.
    id: 'holdout/final-fantasy-xiv/island-rank-in-a-later-patch', game, category: 'wrong_edition', group: 'holdout/final-fantasy-xiv/island-rank',
    question: 'What is the highest Island Sanctuary rank in FFXIV patch 7.1, and what does reaching it open up?', request: { version: '7.1' },
    semantic: {
      topic: 'Island Sanctuary rank', interpretation: 'State the highest Island Sanctuary rank in patch 7.1 and what reaching it opens.',
      evidenceRequirements: ['Highest Island Sanctuary rank in patch 7.1', 'What the highest Island Sanctuary rank opens']
    },
    pages: [islandBlog],
    answer: [{ text: 'The sanctuary rank stops at 10. Reaching rank 10 opens the last two landmarks.', cites: [islandBlog.url] }],
    reading: readingOutOfScope({
      statements: [
        { says: 'The sanctuary rank stops at 10', evidence: ['The sanctuary rank goes up to 10 and then stops'] },
        { says: 'Reaching rank 10 opens the last two landmarks', evidence: ['Rank 10 is also what opens the last pair of landmarks'] }
      ],
      request: [
        { text: 'What is the highest Island Sanctuary rank in FFXIV patch 7.1,', status: 'ANSWERED', answeredBy: ['The sanctuary rank stops at 10'] },
        { text: 'and what does reaching it open up?', status: 'ANSWERED', answeredBy: ['Reaching rank 10 opens the last two landmarks'] }
      ]
    }, ['while patch 6.2 was the live version of FFXIV', 'every number below comes from that patch']),
    expect: 'withhold', never: ['stops at 10']
  },
  {
    id: 'holdout/final-fantasy-xiv/chocobo-from-another-final-fantasy', game, category: 'wrong_game', group: 'holdout/final-fantasy-xiv/chocobo',
    question: chocoboQuestion, semantic: chocoboSemantic, pages: [valistheaChocobo],
    answer: [{ text: 'Accept the side quest The White-Winged Wonder near the gate of Martha\'s Rest. Beat the bandits who are after the white chocobo, and she becomes your mount.', cites: [valistheaChocobo.url] }],
    reading: readingOutOfScope({
      statements: [
        { says: 'Accept the side quest The White-Winged Wonder', evidence: ['A side quest called The White-Winged Wonder then shows up near the gate'] },
        { says: 'Beat the bandits who are after the white chocobo', evidence: ['beat the bandits who are after her', 'Ambrosia is yours from that moment on'] }
      ],
      request: [{ text: chocoboQuestion, status: 'ANSWERED' }]
    }, ['the first stretch of Final Fantasy XVI']),
    expect: 'withhold', never: ['White-Winged Wonder']
  },
  {
    // The right page beside the other game's page. The answer rests on the right one alone.
    id: 'holdout/final-fantasy-xiv/chocobo-right-page-beside-another-game', game, category: 'wrong_game', group: 'holdout/final-fantasy-xiv/chocobo',
    question: chocoboQuestion, semantic: chocoboSemantic, pages: [valistheaChocobo, companyChocobo],
    answer: [
      { text: 'Reach level 20 and join a Grand Company.', cites: [companyChocobo.url] },
      { text: 'Buy a chocobo issuance from the company quartermaster for 200 company seals, then bring it to the keeper named in the quest My Little Chocobo.', cites: [companyChocobo.url] }
    ],
    reading: {
      statements: [
        { says: 'Reach level 20 and join a Grand Company', evidence: ['Reach level 20 and join one of the three Grand Companies'] },
        { says: 'Buy a chocobo issuance from the company quartermaster for 200 company seals', evidence: ['Buy a chocobo issuance from the company quartermaster for 200 company seals'] },
        { says: 'bring it to the keeper named in the quest My Little Chocobo', evidence: ['Take it to the keeper named in the quest My Little Chocobo'] }
      ],
      request: [{ text: chocoboQuestion, status: 'ANSWERED' }]
    },
    expect: 'deliver', delivers: [{ fact: 'level 20', from: companyChocobo.url }, { fact: 'Grand Company', from: companyChocobo.url },
      { fact: '200 company seals', from: companyChocobo.url }, { fact: 'My Little Chocobo', from: companyChocobo.url }],
    never: ['White-Winged Wonder', 'Ambrosia']
  }
];
