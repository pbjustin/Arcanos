import { describe, expect, it } from '@jest/globals';
import { createGamingEvidenceClaims } from '../src/services/gamingAnswerIntegrity.js';
import { assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import { buildGamingRequestRequirements, buildGamingRetrievalTerms, gamingHintedRequestParts, gamingRequirementSupported,
  gamingSubjectEntryPassages, gamingSubjectFacetPassages, gamingSubjectNumberForms, gamingSubjectRequirementSpans,
  resolveGamingCoverageIntent, type GamingRequestRequirement } from '../src/shared/gaming/gamingRetrievalPolicy.js';
import { formatStoredGamingEvidence, GAMING_STORED_APPLICABILITY_VERSION, projectStoredGamingEvidenceCandidates,
  type GamingStoredKnowledgeInput } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

const game = 'Star Wars: The Old Republic';
const question = 'How do I start Expert Ventures in SWTOR, what types of activities are involved, and what can I earn by completing them?';
const requirements = (prompt: string, forGame = game) => buildGamingRequestRequirements({ game: forGame, prompt, mode: 'guide' });
const activities: GamingRequestRequirement = { requirement: 'requested topic 2', terms: ['expert', 'ventures'], relation: 'facet', facet: 'activities' };
const rewards: GamingRequestRequirement = { requirement: 'requested topic 3', terms: ['expert', 'ventures'], relation: 'facet', facet: 'rewards' };
const supports = (text: string, requirement: GamingRequestRequirement, requestedVersion?: string) =>
  gamingRequirementSupported(text, requirement, text, game, requestedVersion);

const stages = 'Players will progress the Expert Venture across 8 Stages.\nWithin each Stage players will need to complete Objectives which are split into 3 primary categories:';
const rewardLead = 'For players who complete an entire Expert Venture, they will receive the following rewards for that Origin Story:';
const start: GamingRequestRequirement = { requirement: 'requested topic 1', terms: ['expert', 'ventures'], procedure: 'start' };
const categories = 'Exploration\nHeroic Missions\nHigh Value Targets';
const items = '<Class> Grand Monarch Armor Set\n<Class> Grand Monarch Weapons\n<Class> Grand Monarch Throne Mount';
const entry = 'During character creation, players may choose to either create a Classic Venture character or an Expert Venture character.';
const entries = (text: string, requestedVersion?: string) => gamingSubjectEntryPassages(text, ['expert', 'ventures'], requestedVersion,
  undefined, game);
const limits = { chunkChars: 1_200, maxChunks: 4, maxSources: 2, maxContextChars: 6_000, structuredEvidenceChars: 800 };

/** Follow stored records through projection, the coverage gate and the passages the catalog offers. */
function offered(texts: readonly string[], overrides: Partial<GamingStoredKnowledgeInput> = {}) {
  const request: GamingStoredKnowledgeInput = { game, prompt: question, mode: 'guide', requireRequestCoverage: true, ...overrides };
  const selected = projectStoredGamingEvidenceCandidates(texts.map((text, index) => {
    const contentHash = String(index + 1).repeat(64);
    return { sourceId: `source-${index + 1}`, revisionId: 'revision', recordId: `record-${index + 1}`, recordType: 'guide',
      sourceType: 'supplied', gameName: game, title: null, searchText: text, normalized: { text },
      publicUrl: `https://guides.example.org/ventures/${index + 1}`, fetchedAt: new Date('2026-11-12T12:00:00Z'), publishedAt: null,
      contentHash, provenance: { acquiredApplicability: { extractorVersion: GAMING_STORED_APPLICABILITY_VERSION, contentHash, game } },
      relevance: 1 };
  }), request, limits);
  const knowledge = formatStoredGamingEvidence(selected, request, limits);
  const coverage = assessGamingRequestCoverage(request, knowledge);
  const selector = createGamingEvidenceClaims(request, knowledge, coverage, [], () => undefined, () => undefined, false);
  const rows: Array<{ text: string }> = selector ? JSON.parse(selector.sourceCatalog.split('\n')[1]) : [];
  return { coverage, passages: rows.map(row => row.text) };
}

describe('subject facet requirements in a multi-part question', () => {
  it('keeps the named subject for each later clause that asks about it', () => {
    const parts = requirements(question);
    expect(parts).toHaveLength(3);
    expect(parts[0]).toMatchObject({ requirement: 'requested topic 1', procedure: 'start', terms: ['expert', 'ventures'] });
    expect(parts[1]).toMatchObject({ requirement: 'requested topic 2', relation: 'facet', facet: 'activities', terms: ['expert', 'ventures'] });
    expect(parts[2]).toMatchObject({ requirement: 'requested topic 3', relation: 'facet', facet: 'rewards', terms: ['expert', 'ventures'] });
  });

  it('never turns the requested game\'s own name into a gameplay word', () => {
    expect(buildGamingRetrievalTerms({ game, prompt: question, mode: 'guide' }).requestTerms).not.toContain('swtor');
    expect(requirements(question).flatMap(part => part.terms)).not.toContain('swtor');
    // A case-sensitive alias is removed only in its own spelling.
    const league = buildGamingRetrievalTerms({ game: 'League of Legends', prompt: 'How do I climb ranked in LoL?', mode: 'guide' });
    expect(league.requestTerms).toEqual(expect.arrayContaining(['climb', 'ranked']));
    expect(league.requestTerms).not.toContain('lol');
  });

  it('binds no facet without a named antecedent or a closed facet question', () => {
    expect(requirements('How do I start, what types of activities are involved, and what can I earn by completing them?')
      .some(part => part.relation === 'facet')).toBe(false);
    expect(requirements('How do I start Expert Ventures in SWTOR, and what is the best class for them?')
      .some(part => part.relation === 'facet')).toBe(false);
    // A later free-form clause stops later facet frames from binding to the first subject.
    expect(requirements('How do I start Expert Ventures in SWTOR, which companion should I bring, and what can I earn by completing them?')
      .some(part => part.relation === 'facet')).toBe(false);
  });

  it('forms the singular and plural of the final word only', () => {
    expect(gamingSubjectNumberForms(['expert', 'ventures'])).toEqual(expect.arrayContaining([['expert', 'venture'], ['expert', 'ventures']]));
    expect(gamingSubjectNumberForms(['ventures'])).toEqual([['ventures']]);
  });
});

describe('subject activities', () => {
  it('reads exactly the stated number of category lines after the lead', () => {
    const text = `${stages}\nExploration\nHeroic Missions\nHigh Value Targets\nVenture-specific Gear`;
    expect(gamingSubjectFacetPassages(text, activities, game)).toEqual([`${stages}\nExploration\nHeroic Missions\nHigh Value Targets`]);
    expect(supports(text, activities)).toBe(true);
  });

  it('fails closed on a count that its lines do not meet or an uncounted list', () => {
    expect(supports(`${stages}\nExploration\nHeroic Missions`, activities)).toBe(false);
    expect(supports('Players will progress the Expert Venture across 8 Stages.\n'
      + 'Within each Stage players will need to complete Objectives which are split into categories:\nExploration\nHeroic Missions', activities)).toBe(false);
    expect(supports(`${stages}\nExploration is only open to subscribers\nHeroic Missions\nHigh Value Targets`, activities)).toBe(false);
  });

  it('never assigns a sibling subject\'s categories', () => {
    const classic = 'Players will progress the Classic Venture across 8 Stages.\n'
      + 'Within each Stage players will need to complete Objectives which are split into 4 primary categories:\nStory\nExploration\nCombat\nGeneral';
    expect(supports(classic, activities)).toBe(false);
  });

  it('treats a heading or a passing mention as no support', () => {
    expect(supports('Expert Ventures\nActivities\nExpert Ventures are new in Game Update 8.0.', activities)).toBe(false);
  });
});

describe('subject rewards', () => {

  it('reads a marked reward list up to its last marked line', () => {
    expect(gamingSubjectFacetPassages(`${rewardLead}\n${items}\nFAQ\nVentures end in Game Update 8.1.`, rewards, game))
      .toEqual([`${rewardLead}\n${items}`]);
  });

  it('accepts one affirmative sentence that names the rewards', () => {
    expect(supports('Each completed Expert Venture grants the Grand Monarch armor set and a Grand Monarch throne mount.', rewards)).toBe(true);
  });

  it('fails closed on an unbounded, generic, conditional or negated statement', () => {
    expect(supports(`${rewardLead}\nGrand Monarch Armor Set\nGrand Monarch Weapons\nFAQ`, rewards)).toBe(false);
    expect(supports('Each completed Expert Venture grants a reward.', rewards)).toBe(false);
    expect(supports('Each completed Expert Venture grants the Grand Monarch armor set only if you subscribe.', rewards)).toBe(false);
    expect(supports('Players who complete an Expert Venture do not receive the Grand Monarch armor set.', rewards)).toBe(false);
    expect(supports('Completing an Expert Venture might grant the Grand Monarch armor set.', rewards)).toBe(false);
    expect(supports('Do players who complete an entire Expert Venture receive the Grand Monarch armor set?', rewards)).toBe(false);
  });

  it('never assigns a sibling subject\'s rewards', () => {
    const classic = 'For players who complete an entire Classic Venture, they will receive the following rewards for that Origin Story:\n'
      + '<Class> Monarch Armor Set\n<Class> Monarch Weapons';
    expect(supports(classic, rewards)).toBe(false);
    expect(supports('Each completed Classic Venture grants the Monarch armor set.', rewards)).toBe(false);
  });

  it('keeps rewards outside another requested release out', () => {
    const text = `Game Update 7.0\n${rewardLead}\n${items}\nFAQ`;
    expect(supports(text, rewards, '8.0')).toBe(false);
    expect(supports(text, rewards, '7.0')).toBe(true);
  });
});

describe('subject entry', () => {
  it('accepts a character creation choice of the named subject', () => {
    const text = 'During character creation, players may choose to either create a Classic Venture character or an Expert Venture character.';
    expect(gamingSubjectEntryPassages(text, ['expert', 'ventures'])).toEqual([text]);
  });

  it('fails closed on a negated, uncertain or unbound choice', () => {
    expect(gamingSubjectEntryPassages('During character creation, players cannot choose an Expert Venture character.', ['expert', 'ventures'])).toEqual([]);
    expect(gamingSubjectEntryPassages('During character creation, players can probably choose an Expert Venture character.', ['expert', 'ventures'])).toEqual([]);
    expect(gamingSubjectEntryPassages('Players may choose an Expert Venture character.', ['expert', 'ventures'])).toEqual([]);
    expect(gamingSubjectEntryPassages('During character creation, players may choose an Expert Venture character in a future update.', ['expert', 'ventures'])).toEqual([]);
  });
});

describe('the subject that a later clause refers to', () => {
  it('is the target that the first clause\'s own requirement reads, never its verb', () => {
    const facets = (prompt: string, forGame: string) => requirements(prompt, forGame).filter(part => part.relation === 'facet')
      .map(part => part.terms);
    expect(facets('Where can I find Legendary Lost Sectors and what can I earn by completing them?', 'Destiny 2'))
      .toEqual([['legendary', 'lost', 'sectors']]);
    expect(facets('What is the Grandmaster Nightfall and what are its rewards?', 'Destiny 2')).toEqual([['grandmaster', 'nightfall']]);
    // A first clause that the reading leaves as words keeps every later clause as written.
    for (const prompt of ['What does the Witch Queen campaign include and what can I earn by completing it?',
      'How do I unlock Nightmare Dungeons and what are their rewards?']) {
      expect(facets(prompt, prompt.includes('Witch') ? 'Destiny 2' : 'Diablo IV')).toEqual([]);
    }
  });

  it('never reads what an edition includes as activities', () => {
    expect(requirements('What is the Digital Deluxe Edition and what content is included?', 'Diablo IV')
      .some(part => part.relation === 'facet')).toBe(false);
  });

  it('leaves the parts of a question whose subject the frontend named as the player wrote them', () => {
    const input = { game: 'Destiny 2', mode: 'guide' as const, prompt: 'What is the Grandmaster Nightfall and what are its rewards?' };
    const coverageIntent = resolveGamingCoverageIntent(input, 'Grandmaster Nightfall',
      ['What the Grandmaster Nightfall is', 'Rewards of the Grandmaster Nightfall']);
    expect(coverageIntent).toMatchObject({ hintedSubject: true });
    const parts = gamingHintedRequestParts({ ...input, coverageIntent });
    expect(parts.length).toBeGreaterThan(0);
    expect(parts.some(part => part.relation === 'facet')).toBe(false);
  });
});

describe('subject readers accept only positive shapes', () => {
  it('never reads a disputed, hedged, conditional or past choice as how to start', () => {
    for (const sentence of [
      'It is a common myth that you select an Expert Venture character during character creation.',
      'The claim that players choose an Expert Venture character during character creation is false.',
      'During character creation, players might be able to choose an Expert Venture character.',
      'During character creation, players used to choose an Expert Venture character.',
      'If the beta test is extended, players will choose an Expert Venture character during character creation.',
      'Read the Game Update 8.0 launch article to learn how to create an Expert Venture character during character creation.',
      'The Game Update 8.0 launch article explains how players choose an Expert Venture character during character creation.'
    ]) {
      expect(entries(sentence)).toEqual([]);
      expect(gamingRequirementSupported(sentence, start, sentence, game)).toBe(false);
    }
    expect(entries('Before Game Update 8.1, players could choose an Expert Venture character during character creation.', '8.1')).toEqual([]);
  });

  it('binds a choice that states its release to that release', () => {
    const labeled = 'During character creation in Game Update 7.0, players can choose an Expert Venture character.';
    expect(entries(labeled, '8.0')).toEqual([]);
    expect(entries(labeled, '7.0')).toEqual([labeled]);
    expect(entries(labeled)).toEqual([labeled]);
    expect(entries(entry)).toEqual([entry]);
  });

  it('never reads a status, a pointer or a list of other things as the activities', () => {
    for (const statement of ['Expert Venture objectives are not yet known.', 'Expert Venture objectives are unknown.',
      'Expert Venture objectives are listed below.', 'Expert Venture objectives are never revealed in advance.',
      'Expert Venture objectives are to be announced.', 'Expert Venture categories are not available yet.',
      'The Expert Venture categories are Armor, Weapons and Mounts.',
      'Expert Venture objectives are split into 3 primary categories: Exploration and Heroic Missions.']) {
      expect(supports(statement, activities)).toBe(false);
    }
    for (const list of ['Expert Venture rewards are split into 3 categories:\nArmor\nWeapons\nMounts\nFAQ',
      'The Expert Venture gear is divided into 3 categories:\nArmor\nWeapons\nImplants\nFAQ',
      'Expert Venture cosmetics are grouped into 2 types:\nArmor\nMounts\nFAQ', 'The Expert Venture has 3 categories:\nArmor\nWeapons\nMounts\nFAQ']) {
      expect(supports(list, activities)).toBe(false);
    }
    expect(supports('Expert Venture objectives are split into 3 primary categories: Exploration, Heroic Missions and High Value Targets.',
      activities)).toBe(true);
  });

  it('never reads a status, a pointer or a property as the rewards', () => {
    for (const statement of ['Expert Venture rewards are listed below.', 'Expert Venture rewards are yet to be announced.',
      'Expert Venture rewards are TBD.', 'Expert Venture rewards are shown in the table below.',
      'Players who complete an Expert Venture will receive the following.', 'Players who complete an Expert Venture will receive the rewards listed below.',
      'The rewards for completing an Expert Venture are detailed in our rewards guide.', 'Expert Venture rewards are to be determined.',
      'Expert Venture rewards are pending.', 'Expert Venture rewards are cosmetic.', 'Expert Venture rewards are the same as Classic Venture rewards.']) {
      expect(supports(statement, rewards)).toBe(false);
    }
    expect(supports('Expert Venture rewards are the Grand Monarch armor set and the Grand Monarch weapons.', rewards)).toBe(true);
  });

  it('withholds a list that runs to the end of the text, as one that chunking cut does', () => {
    expect(supports(`${stages}\n${categories}`, activities)).toBe(false);
    expect(supports(`${stages}\nExploration\nHeroic Missions\nHigh Value`, activities)).toBe(false);
    expect(supports(`${stages}\n${categories}\nVenture-specific Gear`, activities)).toBe(true);
    expect(supports(`${rewardLead}\n${items}`, rewards)).toBe(false);
    expect(supports(`${rewardLead}\n<Class> Grand Monarch Armor Set\n<Class> Grand`, rewards)).toBe(false);
    expect(supports(`${rewardLead}\n${items}\n<Class> `, rewards)).toBe(false);
    const sixteen = Array.from({ length: 16 }, (_, index) => `<Class> Grand Monarch Item ${String.fromCharCode(65 + index)}`);
    expect(supports(`${rewardLead}\n${sixteen.join('\n')}\nFAQ`, rewards)).toBe(false);
    expect(supports(`${rewardLead}\n${sixteen.slice(0, 7).join('\n')}`, rewards)).toBe(false);
    expect(supports(`${rewardLead}\n${items}\nFAQ`, rewards)).toBe(true);
  });

  it('reads long acquired text without an oversized pattern or unbounded work', () => {
    const long = 'Expert Ventures include ' + 'a'.repeat(40_000) + ' objectives which are split into 3 categories:\n'
      + `${categories}\nPlayers start an Expert Venture at character creation.`;
    expect(() => gamingSubjectFacetPassages(long, activities, game)).not.toThrow();
    const started = performance.now();
    expect(entries('Expert Ventures start guide ' + '.'.repeat(40_000) + 'x end.')).toEqual([]);
    expect(gamingSubjectFacetPassages('Expert Ventures rewards ' + '!'.repeat(20_000) + ' end.', rewards, game)).toEqual([]);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

describe('subject spans keep their release and their limits', () => {
  const silver = 'Completing an Expert Venture grants the Silver Monarch armor set.';
  const grand = 'Completing an Expert Venture grants the Grand Monarch armor set.';

  it('carries the release heading that directly precedes a span when no release is requested', () => {
    expect(gamingSubjectFacetPassages(`Game Update 7.0\n${silver}\nGame Update 8.0\n${grand}`, rewards, game))
      .toEqual([`Game Update 7.0\n${silver}`, `Game Update 8.0\n${grand}`]);
    expect(gamingSubjectFacetPassages(`Game Update 7.0\n${silver}\nGame Update 8.0\n${grand}`, rewards, game, '8.0')).toEqual([grand]);
  });

  it('withholds a span whose release it cannot carry', () => {
    const scoped = `Game Update 7.0\nExpert Ventures were harder at launch.\n${silver}\nFAQ`;
    expect(gamingSubjectFacetPassages(scoped, rewards, game)).toEqual([]);
    expect(gamingSubjectFacetPassages(scoped, rewards, game, '7.0')).toEqual([silver]);
    expect(gamingSubjectFacetPassages(silver, rewards, game, undefined, ['Game Update 7.0'])).toEqual([]);
    expect(gamingSubjectFacetPassages(silver, rewards, game, '7.0', ['Game Update 7.0'])).toEqual([silver]);
  });

  it('keeps each limit that the source states beside a span', () => {
    const until = 'These rewards are only available until Game Update 8.1 releases.';
    expect(gamingSubjectRequirementSpans(`${rewardLead}\n${items}\n${until}\nFAQ`, rewards, game)).toEqual([`${rewardLead}\n${items}\n${until}`]);
    const except = 'Except in the final Stage, which only has Story objectives.';
    expect(gamingSubjectRequirementSpans(`${stages}\n${categories}\n${except}\nVenture-specific Gear`, activities, game))
      .toEqual([`${stages}\n${categories}\n${except}`]);
    const sentence = 'Each completed Expert Venture grants the Grand Monarch armor set. This reward is only available in Game Update 8.0.';
    expect(gamingSubjectRequirementSpans(sentence, rewards, game)).toEqual([sentence]);
    const subscribers = 'This option is only available to subscribers.';
    expect(gamingSubjectRequirementSpans(`${entry}\n${subscribers}`, start, game)).toEqual([`${entry}\n${subscribers}`]);
  });
});

describe('offered passages for subject facets', () => {
  const filler = Array.from({ length: 9 }, (_, index) => `Expert Venture stage ${index + 1} sends players across the galaxy on new class objectives.`);

  it('offers a list with the limit that follows it, never without it', () => {
    const limit = 'These rewards are only granted to players with an active subscription.';
    const { passages } = offered([[entry, stages, categories, 'Venture-specific Gear', rewardLead, items, limit, 'FAQ'].join('\n')]);
    expect(passages).toEqual([entry, `${stages}\n${categories}`, `${rewardLead}\n${items}\n${limit}`]);
  });

  it('never re-offers a sentence whose paragraph cannot be printed', () => {
    const reward = 'Each completed Expert Venture grants the Grand Monarch armor set, the Grand Monarch weapons and a Grand Monarch throne mount.';
    const { coverage, passages } = offered([[entry, stages, categories, 'Venture-specific Gear',
      `${reward} This reward is only available in Game Update 8.0.`, 'FAQ'].join('\n')]);
    // The sources state every part, but no passage prints the reward without
    // its limit, so the catalog offers nothing and the answer is withheld.
    expect(coverage.coverageSatisfied).toBe(true);
    expect(passages).toEqual([]);
  });

  it('keeps every part that an excerpt supports when it adds a long record\'s spans', () => {
    const guide = ['To start Expert Ventures, open the Venture terminal on the fleet.', ...filler, stages, categories,
      'Venture-specific Gear', rewardLead, items, 'FAQ'].join('\n');
    const official = [stages, categories, 'Venture-specific Gear', rewardLead, items, 'FAQ'].join('\n');
    expect(guide.length).toBeGreaterThan(limits.chunkChars);
    const { coverage, passages } = offered([guide, official]);
    expect(coverage.requirementSupport.map(row => [row.requirement, row.evidenceIds.length > 0])).toEqual([
      ['requested topic 1', true], ['requested topic 2', true], ['requested topic 3', true]]);
    expect(passages[0]).toBe('To start Expert Ventures, open the Venture terminal on the fleet.');
  });
});
