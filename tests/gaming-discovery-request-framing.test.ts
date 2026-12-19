import { describe, expect, it } from '@jest/globals';
import { buildGamingRequestRequirements, buildGamingRetrievalTerms, gamingSemanticTerms, prioritizeGamingTerms,
  safeGamingEvidenceMetadata, scopeGamingEvidenceParagraphs }
  from '../src/shared/gaming/gamingRetrievalPolicy.js';
import { assessGamingRequestCoverage } from '../src/shared/gaming/gamingClearEvidence.js';
import type { GamingStoredKnowledgeContext } from '../src/shared/gaming/gamingStoredEvidenceCore.js';

function knowledge(game: string, paragraphs: string[]): GamingStoredKnowledgeContext {
  const sources = paragraphs.map((text, index) => ({ sourceId: `framing-source-${index}`, game,
    url: `https://request-framing.example/guide-${index}`, sourceType: 'supplied', origin: 'live' as const,
    fetchedAt: '2026-11-09T00:00:00.000Z', snippet: text }));
  return { context: paragraphs.join('\n\n'), sources, evidence: paragraphs.map((text, index) => ({
    sourceId: sources[index].sourceId, revisionId: `framing-revision-${index}`, recordId: `framing-record-${index}`,
    publicUrl: sources[index].url, recordType: 'guide', text, lexicalScore: 1, combinedScore: 1,
    provenance: { fetchedAt: sources[index].fetchedAt }
  })) };
}

describe('source discovery language remains retrieval framing', () => {
  it('retains later equivalents and section hints in the bounded local ranking even when the first goals fill it', () => {
    const terms = gamingSemanticTerms([
      'Salt Lock', 'Skiff passage via narrow floodgate near old harbor', 'Energy usage per crossing at low tide',
      'Fuel requirements during storm conditions', 'Canal alternatives', 'Return crossing', 'Navigation charts',
      'Burning charges may mean consuming energy'
    ]);
    expect(terms).toHaveLength(16);
    expect(terms).toEqual(expect.arrayContaining(['salt', 'lock', 'skiff', 'energy', 'fuel', 'canal', 'return',
      'navigation', 'charts', 'burning', 'charges']));
    expect(prioritizeGamingTerms(['open', 'salt', 'lock', 'skiff'], terms)).toEqual(['salt', 'lock', 'skiff', 'open']);
  });

  it('keeps the named quest and binds source-qualified restrictions to the acquired action', () => {
    const prompt = 'How do I complete the quest “Taking Care of Business” in Skyrim? '
      + 'Use live grounded research and cite the steps. Include any restrictions the source gives for completing the job.';
    const input = { prompt, game: 'Skyrim', mode: 'guide' as const };
    expect(buildGamingRequestRequirements(input)).toEqual([expect.objectContaining({ completionTitle: 'Taking Care of Business' })]);
    expect(assessGamingRequestCoverage(input, knowledge('Skyrim', ['The job has restrictions.'])).coverageSatisfied).toBe(false);
    expect(assessGamingRequestCoverage(input, knowledge('Skyrim',
      ['To finish Taking Care of Business, return the gold without losing a coin.'])).coverageSatisfied).toBe(true);
    const extra = prompt.replace('any restrictions the source gives for completing the job', 'the restrictions on trading and the reward');
    expect(buildGamingRequestRequirements({ ...input, prompt: extra })).toHaveLength(3);
  });

  const mission = 'How do I complete the opening mission “The Cousins Bellic” in Grand Theft Auto IV?';
  it.each([
    'Use live grounded research and cite the sources for the steps. Keep the walkthrough limited to this mission.',
    'Cite your sources.', 'Look it up online.', 'Verify your answer.', 'Give me a detailed explanation.',
    'Keep it short.', 'Limit the walkthrough to this mission.', 'Research this for me.',
    'Please perform independent web research and provide verified references for each step.',
    'Can you check the facts online? Show me the citations.'
  ])('matches the gameplay-only requirements for %s', instruction => {
    const bare = { game: 'Grand Theft Auto IV', prompt: mission, mode: 'guide' as const };
    const framed = { ...bare, prompt: mission + ' ' + instruction };
    expect(buildGamingRetrievalTerms(framed)).toEqual(buildGamingRetrievalTerms(bare));
    expect(buildGamingRequestRequirements(framed)).toEqual(buildGamingRequestRequirements(bare));
    expect(buildGamingRequestRequirements(framed)).toMatchObject([{ terms: ['cousins', 'bellic'] }]);
  });

  it('keeps both gameplay questions when a presentation clause consumes the conjunction', () => {
    const input = { game: 'Elden Ring', prompt: 'How do Sites of Grace work? Keep it short and how do Stakes of Marika work?' };
    const bare = { ...input, prompt: 'How do Sites of Grace work? How do Stakes of Marika work?' };
    const requirements = buildGamingRequestRequirements(input);
    expect(requirements).toEqual(buildGamingRequestRequirements(bare));
    expect(requirements.map(item => item.relation)).toEqual(['function', 'function']);
    expect(assessGamingRequestCoverage(input, knowledge(input.game, ['Sites of Grace let you rest.'])).coverageSatisfied).toBe(false);
  });

  it('keeps quoted conjunctions, independent questions and actual game uses of research and live', () => {
    const input = { game: 'Kepler Garden', prompt: 'Look it up online. How do I finish the quest “Live and Research”? How do I collect research points? Cite your sources.' };
    expect(buildGamingRequestRequirements(input).map(item => item.terms)).toEqual([['live', 'research'], ['collect', 'research', 'points']]);
    for (const prompt of ['How do I use live bait?', 'How do I research live specimens?', 'Where can I find “Research This For Me”?']) {
      expect(buildGamingRetrievalTerms({ ...input, prompt }).focusTerms).toEqual(expect.arrayContaining([prompt.includes('live') ? 'live' : 'research']));
    }
  });

  it('requires the named objective as well as requested details and never fills them with frontend assertions', () => {
    const request = { game: 'Wild Vista', prompt: 'How do I complete the quest “Silver Spring”, including the reward and key location?',
      semanticTerms: ['reward', 'location'] };
    expect(buildGamingRequestRequirements(request).map(item => item.terms)).toEqual([['silver', 'spring'], ['reward'], ['key', 'location']]);
    expect(assessGamingRequestCoverage(request, knowledge(request.game,
      ['The reward is gold. The key location is the cabin.'])).coverageSatisfied).toBe(false);
  });

  it('does not demand literal source-discovery wording or a second introductory topic for the exact Elite question', () => {
    const input = { game: 'Elite Dangerous', mode: 'guide' as const,
      prompt: 'Find a detailed guide explaining system colonisation and how to get started.' };
    expect(buildGamingRetrievalTerms(input).focusTerms).toEqual(['system', 'colonisation']);
    expect(buildGamingRequestRequirements(input)).toEqual([]);
    expect(assessGamingRequestCoverage(input, knowledge(input.game, [
      'In Elite Dangerous, system colonisation starts by purchasing a claim, deploying the colonisation ship, and delivering construction commodities.'
    ])).coverageSatisfied).toBe(true);
    expect(input.prompt).toBe('Find a detailed guide explaining system colonisation and how to get started.');
  });

  it('keeps the two exact Chapter 2 party roles and treats spoiler avoidance as an answer constraint', () => {
    const input = { game: 'Xenoblade Chronicles 2', mode: 'guide' as const, spoilerMode: 'none' as const,
      prompt: 'Find a Chapter 2 guide for Rex as DPS and Nia as healer. Avoid later-story spoilers.' };
    expect(buildGamingRequestRequirements(input).map(requirement => requirement.terms)).toEqual([
      ['chapter', 'rex', 'dps'], ['nia', 'healer']
    ]);
    expect(assessGamingRequestCoverage(input, knowledge(input.game, [
      'In Chapter 2, Rex as DPS uses auto-attacks to recharge Arts and cancels an auto-attack into an Art at the timing ring.',
      'Nia as healer uses Dromarch and healing potions to restore the party health.'
    ])).coverageSatisfied).toBe(true);
    expect(safeGamingEvidenceMetadata('Chapter 9: SPOILER_SENTINEL', input)).toBe('');
    expect(input.prompt).toContain('Avoid later-story spoilers.');
  });

  it('retains the Samurai build topic without making major-spoiler avoidance a gameplay fact', () => {
    const input = { game: 'Elden Ring', prompt: 'Find a good early-game Samurai build guide. No major spoilers.' };
    expect(buildGamingRetrievalTerms(input).focusTerms).toEqual(['early', 'samurai', 'build']);
    expect(buildGamingRequestRequirements(input)).toEqual([]);
  });

  it('does not grant coverage for an independent missing gameplay mechanic', () => {
    const input = { game: 'Elite Dangerous', prompt: 'Find a detailed guide explaining system colonisation and surface prospecting.' };
    const result = assessGamingRequestCoverage(input, knowledge(input.game, [
      'System colonisation starts by purchasing a claim and delivering construction commodities.'
    ]));
    expect(result.coverageSatisfied).toBe(false);
    expect(buildGamingRequestRequirements(input).map(requirement => requirement.terms)).toEqual([
      ['system', 'colonisation'], ['surface', 'prospecting']
    ]);
  });

  it('retains a concrete getting-started subject rather than removing its mechanic', () => {
    const input = { game: 'Elite Dangerous', prompt: 'Find a guide explaining system colonisation and how to get started with surface prospecting.' };
    expect(buildGamingRequestRequirements(input)[1]).toMatchObject({ terms: ['surface', 'prospecting'], procedure: 'start' });
    expect(assessGamingRequestCoverage(input, knowledge(input.game, [
      'System colonisation starts by purchasing a claim and delivering construction commodities.'
    ])).coverageSatisfied).toBe(false);
    expect(assessGamingRequestCoverage(input, knowledge(input.game, [
      'System colonisation starts by purchasing a claim and delivering construction commodities.',
      'To begin surface prospecting, equip the surface scanner and inspect the selected terrain.'
    ])).coverageSatisfied).toBe(true);
  });

  it.each([
    ['How do I find the Copper Key and open the Silver Gate?', ['find', 'copper', 'key']],
    ['Explain how to get started with copper smelting and iron forging.', ['copper', 'smelting']],
    ['Find a guide explaining the quest "How to Get Started" and the Copper Gate.', ['quest', 'started']],
    ['How do I complete the quest "Avoid later-story spoilers"?', ['quest', 'avoid', 'later', 'story']]
  ])('preserves actual action and literal title terms: %s', (prompt, terms) => {
    const focus = buildGamingRetrievalTerms({ game: 'Synthetic Voyage', prompt }).focusTerms;
    expect(focus).toEqual(expect.arrayContaining(terms));
  });

  it('leaves synonym-only unsupported evidence unsupported', () => {
    const input = { game: 'Copper Voyage', prompt: 'Find a guide explaining rainwheel activation and spindle placement.' };
    expect(assessGamingRequestCoverage(input, knowledge(input.game, [
      'Restart the watermill by fitting the axle and opening the floodgate.'
    ])).coverageSatisfied).toBe(false);
  });

  it('retains directly adjacent stat instructions after the factual Samurai build anchor', () => {
    const input = { game: 'Elden Ring', mode: 'guide' as const, spoilerMode: 'none' as const,
      prompt: 'Find a good early-game Samurai build guide. No major spoilers.' };
    const scoped = scopeGamingEvidenceParagraphs('In Elden Ring, an early-game Samurai build uses the Uchigatana and Unsheathe. '
      + 'Prioritize Vigor for survival, then meet Dexterity requirements. Raise Endurance enough for a medium equipment load.', input);
    expect(scoped).toContain('Prioritize Vigor');
    expect(scoped).toContain('Dexterity requirements');
    expect(scoped).toContain('medium equipment load');
  });

  it('keeps a bounded build recommendation with its sourced actions between explicit topical statements', () => {
    const input = { game: 'Amber Chasm', mode: 'guide' as const, spoilerMode: 'none' as const,
      prompt: 'What is a good archer build now?' };
    const lead = 'In Amber Chasm, a good archer build uses the yew bow and Marksmanship for ranged attacks.';
    const allocation = 'Allocate vigor for survival and focus for aim.';
    const execution = 'Use a ranged shot to open combat, then recover stamina before shooting again.';
    const equipment = 'Upgrade the bow before increasing arrow variety.';
    const end = 'This archer build favors safe positioning over trading hits.';
    const facts = [lead, allocation, execution, equipment, end];
    expect(scopeGamingEvidenceParagraphs(facts.join(' '), input)).toBe(facts.join('\n\n'));
    expect(scopeGamingEvidenceParagraphs(facts.slice(0, -1).join(' '), input)).not.toContain(allocation);
    const unrelated = 'Visit the funeral when the ruler reveals the hidden heir.';
    expect(scopeGamingEvidenceParagraphs([lead, unrelated, end].join(' '), input)).not.toContain(unrelated);
  });

  it.each(['none', 'light'] as const)('%s excludes unrelated Raise-led narrative after a matching build and stat instruction', spoilerMode => {
    const input = { game: 'Elden Ring', mode: 'guide' as const, spoilerMode,
      prompt: 'Find a good early-game Samurai build guide. No major spoilers.' };
    const anchor = 'In Elden Ring, an early-game Samurai build uses the Uchigatana and Unsheathe.';
    const advice = 'Prioritize Vigor for survival, then meet Dexterity requirements.';
    for (const unrelated of ['Raise the black banner after the final ruler reveals the hidden heir.',
      'Then raise the final monument when the navigator betrays the crew.']) {
      expect(scopeGamingEvidenceParagraphs(`${anchor} ${advice} ${unrelated}`, input)).toBe(`${anchor}\n\n${advice}`);
    }
  });

  it('does not treat a shared Raise verb as topical continuity', () => {
    const input = { mode: 'guide' as const, spoilerMode: 'none' as const, prompt: 'Explain the early-game Samurai build.' };
    const anchor = 'Raise weapon readiness for the early-game Samurai build.';
    expect(scopeGamingEvidenceParagraphs(`${anchor} Raise the black banner after the final ruler reveals the hidden heir.`, input))
      .toBe(anchor);
  });

  it('retains source-stated unfamiliar attribute and equipment requirements with their qualification', () => {
    const input = { mode: 'guide' as const, spoilerMode: 'none' as const, prompt: 'Explain the early-game Prismweaver build.' };
    const anchor = 'An early-game Prismweaver build uses the amber lens and silver robe.';
    const advice = 'Raise Insight enough for the named equipment requirement.';
    const qualification = 'This guide does not establish current patch balance or late-game requirements.';
    const scoped = scopeGamingEvidenceParagraphs(`${anchor} ${advice} ${qualification}`, input);
    expect(scoped).toBe(`${anchor}\n\n${advice}\n\n${qualification}`);
  });

  describe('a sentence that limits the selected instruction', () => {
    const input = { game: 'Brasswick Vaults', mode: 'guide' as const, spoilerMode: 'none' as const, prompt: 'How do I open the vault?' };
    const lead = 'The inn stands at the north end of Brasswick.';
    const instruction = 'Pull the brass lever to open the vault.';
    const tail = 'The market sells rope and lanterns.';
    const limits: Array<[string, string]> = [
      ['a requirement', 'This requires the silver key.'],
      ['an earlier step', 'You must first light both braziers.'],
      ['a missing item', 'Without the warding charm the trap fires.'],
      ['an additional need', 'You will also need ten oak planks.'],
      ['a labelled warning', 'Warning: the floor collapses unless you step back at once.']
    ];

    it.each(limits)('keeps %s from a flattened record', (_label, limit) => {
      expect(scopeGamingEvidenceParagraphs([lead, instruction, limit, tail].join(' '), input)).toBe(`${instruction}\n\n${limit}`);
    });

    it.each(limits)('keeps %s from its own paragraph', (_label, limit) => {
      expect(scopeGamingEvidenceParagraphs([lead, instruction, limit, tail].join('\n\n'), input)).toBe(`${instruction}\n\n${limit}`);
    });

    it.each(['Hard mode This only works after both guards are defeated.',
      'Common mistakes You cannot do this until both braziers are lit.'
    ])('keeps a limit that extraction joined to its heading (%s)', limit => {
      expect(scopeGamingEvidenceParagraphs([lead, instruction, limit, tail].join(' '), input)).toBe(`${instruction}\n\n${limit}`);
    });

    it.each(['It turns out the innkeeper murdered the king and hid the crown inside.',
      'They never found the body of the king after the fire.',
      'The innkeeper must die before the king returns.',
      'If you want better armor, visit the smith in Ironhold.',
      'Note: the innkeeper is the murderer.',
      'This requires the silver key. The innkeeper, who murdered the king, carries it.'
    ])('does not attach a sentence with its own subject (%s)', sentence => {
      expect(scopeGamingEvidenceParagraphs([instruction, sentence, tail].join(' '), input).split('\n\n')
        .filter(unit => /innkeeper|king|armor/u.test(unit))).toEqual([]);
      expect(scopeGamingEvidenceParagraphs([instruction, sentence, tail].join('\n\n'), input)).toBe(instruction);
    });
  });

  it('retains an explicitly connected Raise instruction outside a build request', () => {
    const input = { mode: 'guide' as const, spoilerMode: 'none' as const, prompt: 'How do I use the amber shield?' };
    const anchor = 'The amber shield blocks the guardian beam.';
    const advice = 'Raise the amber shield when the guardian prepares the beam.';
    expect(scopeGamingEvidenceParagraphs(`${anchor} ${advice}`, input)).toBe(`${anchor}\n\n${advice}`);
  });

  it('does not import stat instructions from an independent paragraph or an unrelated story sentence', () => {
    const input = { game: 'Elden Ring', mode: 'guide' as const, spoilerMode: 'none' as const, prompt: 'Explain the early-game Samurai build.' };
    const anchor = 'In Elden Ring, an early-game Samurai build uses the Uchigatana and Unsheathe.';
    expect(scopeGamingEvidenceParagraphs(`${anchor}\n\nPrioritize SPOILER_SENTINEL after the final story revelation.`, input)).toBe(anchor);
    expect(scopeGamingEvidenceParagraphs(`${anchor} The final villain is SPOILER_SENTINEL.`, input)).toBe(anchor);
  });

  it('retains the established four-successor ceiling for consecutive stat instructions', () => {
    const input = { game: 'Elden Ring', mode: 'guide' as const, spoilerMode: 'none' as const, prompt: 'Explain the early-game Samurai build.' };
    const body = 'In Elden Ring, an early-game Samurai build uses the Uchigatana. '
      + ['Vigor', 'Dexterity', 'Endurance', 'Strength', 'Faith', 'Arcane'].map(stat => `Raise ${stat} for its named equipment requirement.`).join(' ');
    const scoped = scopeGamingEvidenceParagraphs(body, input);
    expect(scoped).toContain('Raise Strength');
    expect(scoped).not.toContain('Raise Faith');
    expect(scoped).not.toContain('Raise Arcane');
  });
});
