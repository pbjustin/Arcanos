import {
  buildGamingRequestRequirements, buildGamingRetrievalTerms, gamingAttributableClaimText, gamingMechanicClaims,
  gamingPatchClaims, gamingRequirementSupported, gamingTermCoverage, hasGamingReleaseWideBalanceAbsence,
  resolveGamingUserDecisionGap, safeGamingEvidenceMetadata, scopeGamingEvidenceParagraphs
} from '../src/shared/gaming/gamingRetrievalPolicy.js';
import { isGamingPatchChangeQuestion, resolveGamingFreshnessDisposition } from '../src/shared/gaming/gamingQuestionFreshnessPolicy.js';

describe('game-independent evidence relationships', () => {
  const mechanic = (prompt: string) => buildGamingRequestRequirements({ game: 'Tidal Archive', mode: 'guide', prompt })[0];
  const loom = mechanic('How does the Prism Loom work?');
  test('keeps an explicit question-mark choice open until the player selects an option', () => {
    const prompt = "Recommend a build. I'm undecided between bleed and pure Dexterity?";
    expect(resolveGamingUserDecisionGap({ prompt }).clarification).toBe('Do you prefer bleed or pure Dexterity?');
    expect(resolveGamingUserDecisionGap({ prompt, constraints: ['pure Dexterity'] }).clarification).toBeUndefined();
    for (const question of [prompt + ' Choose one for me.', 'Compare bleed and pure Dexterity?',
      'What is the difference between bleed and pure Dexterity?']) {
      expect(resolveGamingUserDecisionGap({ prompt: question }).clarification).toBeUndefined();
    }
  });
  test('keeps the preposition of each coordinated destination', () => {
    const location = { ...loom, relation: 'location' as const };
    const claims = gamingMechanicClaims('Prism Loom is near the inlet and behind the gate.', location);
    expect(claims).toEqual(['near:inlet', 'behind:gate']);
    expect(gamingMechanicClaims('Prism Loom is near the inlet and the gate.', location)).toEqual(['near:inlet', 'near:gate']);
  });

  test('applies a trailing condition to the entire coordinated effect', () => {
    const source = gamingMechanicClaims('Prism Loom restores health and stamina only when charged.', loom);
    expect(source).toEqual(['restore:health only when charged', 'restore:stamina only when charged']);
    expect(source).not.toContain(gamingMechanicClaims('Prism Loom restores health.', loom)[0]);
    expect(source).toContain(gamingMechanicClaims('Prism Loom restores health only when charged.', loom)[0]);
  });

  test('keeps an unrelated preceding assertion from qualifying the next mechanic', () => {
    const input = { game: 'Tidal Archive', mode: 'guide' as const, prompt: 'How does the Prism Loom work?' };
    const fact = 'Use Prism Loom to make progress Prism Loom restores stamina.';
    const prior = 'The ferry is a shortcut, not a destination.';
    expect(scopeGamingEvidenceParagraphs(prior + ' ' + fact, input)).toBe(fact);
    expect(scopeGamingEvidenceParagraphs(prior + '\n\n' + fact, input)).toBe(fact);
    expect(scopeGamingEvidenceParagraphs(prior + ' Prism Loom restores stamina.', input)).toBe('');
    for (const warning of ['If you do not have a pass, wait at the gate.', 'A pass is required, not a ticket.',
      'A pass is needed, not a ticket.', 'A key is essential, not a bonus.', 'The effect depends on weather, not a level.',
      'The next claim is a myth, not a fact.', 'The following is a myth, not a guide.',
      'The Prism Loom is a map marker, not a recovery point.', 'Do not try this at night.', 'This is a rumor, not a fact.',
      'A gate opens only after sunset, not at dawn.', 'A pass is a prerequisite, not a suggestion.',
      'The ferry is a shortcut, not a route you can use if hurt.', 'Use the ferry, not the bridge.']) {
      expect(scopeGamingEvidenceParagraphs(warning + ' ' + fact, input)).toBe('');
    }
    expect(scopeGamingEvidenceParagraphs(fact + ' This works only at dawn.', input)).toBe('');
  });

  test('compares the requested mechanic condition independently of its position at delivery', () => {
    const request = mechanic('What does the Prism Loom do when charge is below 20%?');
    expect(request.condition).toBe('when charge is below 20%');
    const claims = (source: string) => gamingMechanicClaims(source, request, true);
    const expected = ['restore:health when charge is below 20%', 'restore:stamina when charge is below 20%'];
    expect(claims('When charge is below 20%, the Prism Loom restores health and stamina.')).toEqual(expected);
    expect(claims('The Prism Loom restores health and stamina when charge is below 20%.')).toEqual(expected);
    expect(claims('When charge is below 10%, the Prism Loom restores health.')).toEqual([]);
    expect(claims('The Prism Loom restores health except when charge is below 20%.')).toEqual([]);
    expect(claims('The Prism Loom restores health when charge is below 20% and rising.')).toEqual([]);
    expect(claims('The Prism Loom restores health. When charge is below 20%, the Moon Gate opens.')).toEqual([]);
  });

  test.each(['only at night', 'only in the rain', 'only on the ridge', 'only with a pearl'])(
    'keeps a trailing prerequisite attached to both effects: %s', condition => {
      const claims = gamingMechanicClaims('Prism Loom restores health and stamina ' + condition + '.', loom);
      expect(claims).toEqual(['restore:health ' + condition.replace(' a ', ' ').replace(' the ', ' '),
        'restore:stamina ' + condition.replace(' a ', ' ').replace(' the ', ' ')]);
    });

  test('removes only a matching platform qualifier from a patch topic', () => {
    const prompt = 'What changed in the latest patch for PlayStation 5?';
    const scoped = { game: 'Tidal Archive', platform: 'PlayStation 5', prompt };
    expect(buildGamingRequestRequirements(scoped)[0].patchScope).toBe('release');
    expect(buildGamingRequestRequirements({ ...scoped, platform: 'Steam' })[0].patchScope).toBe('topic');
    expect(buildGamingRequestRequirements({ ...scoped, prompt: prompt.replace('changed', 'changed about the Prism Loom') })[0])
      .toMatchObject({ patchScope: 'topic', terms: ['prism', 'loom'] });
  });

  test('strips a passive release frame without losing a named topic', () => {
    expect(mechanic('What changes were made in the latest patch?')).toMatchObject({ patchScope: 'release' });
    expect(mechanic('What changes were made to the Prism Loom in the latest patch?')).toMatchObject({
      patchScope: 'topic', terms: ['prism', 'loom']
    });
  });

  test('distinguishes the actor from the affected target without losing amounts', () => {
    const patch = mechanic('What changed in the latest patch?');
    const source = gamingPatchClaims('Increased damage of attacks by summoned allies by 10%.', patch);
    expect(source).toHaveLength(1);
    expect(gamingPatchClaims('Damage of attacks by summoned allies was increased by 10 percent.', patch)).toEqual(source);
    expect(gamingPatchClaims('Increased damage of attacks on summoned allies by 10%.', patch)).not.toEqual(source);
    expect(gamingPatchClaims('Increased damage of attacks by summoned allies by 20%.', patch)).not.toEqual(source);
  });

  test('binds a completed fix to the triggering action, subject, effect and full condition', () => {
    const patch = mechanic('What changed in the latest patch?');
    const claims = (text: string) => gamingPatchClaims(text, patch);
    const source = claims('Fixed a bug where activating Star Bloom during a storm would restore mana twice.');
    expect(source).toHaveLength(1);
    const report = 'Fixed an issue where Star Bloom could restore mana twice when activated during a storm.';
    expect(claims(report)).toEqual(source);
    expect(claims('An issue where Star Bloom could restore mana twice when activated during a storm was fixed.')).toEqual(source);
    for (const changed of [
      report.replace('Star Bloom', 'Sun Bell'), report.replace('restore', 'drain'),
      report.replace('mana', 'health'), report.replace('twice', 'once'),
      report.replace('activated', 'disabled'), report.replace('during', 'after'),
      report.replace(' during a storm', ''), report.replace('could', 'could not'),
      report.replace('Fixed', 'Could fix'), report.replace('Fixed', 'Never fixed')
    ]) expect(claims(changed)).not.toEqual(source);
  });

  test('keeps unfamiliar measured attributes bound to the affected subject and quantity', () => {
    const patch = mechanic('What changed in the latest patch?');
    const source = gamingPatchClaims('Increased the healing of Moonwell by 15%.', patch);
    expect(source).toHaveLength(1);
    const passive = 'Moonwell healing was increased by 15%.';
    expect(gamingPatchClaims(passive, patch)).toEqual(source);
    for (const changed of [passive.replace('increased', 'reduced'), passive.replace('15', '50'),
      passive.replace('by', 'to'), passive.replace('Moonwell', 'Nightfall'), passive.replace('was', 'was not')]) {
      expect(gamingPatchClaims(changed, patch)).not.toEqual(source);
    }
  });

  test.each([
    ['Increased the duration of Silken Veil from 4 seconds to 7 seconds.',
      'The duration of Silken Veil was increased from 4 seconds to 7 seconds.',
      'The duration of Silken Veil was increased from 5 seconds to 7 seconds.'],
    ['Fixed a bug where using Echo Bell near a shrine would grant experience twice.',
      'Fixed an issue where Echo Bell could grant experience twice when used near a shrine.',
      'Fixed an issue where Echo Bell could grant experience twice when used away from a shrine.'],
    ['Decreased Frostwalk cooldown by 20% in PvP only.',
      'Frostwalk cooldown was reduced by 20% in PvP only.',
      'Frostwalk cooldown was reduced by 20% in PvE only.'],
    ['Fixed an issue that caused River Wisps to give Sun Moths a shield at night.',
      'Fixed a bug where River Wisps would give Sun Moths a shield at night.',
      'Fixed a bug where Sun Moths would give River Wisps a shield at night.']
  ])('preserves roles in independent release examples for %s', (source, equivalent, different) => {
    const patch = mechanic('What changed in the latest patch?');
    const claims = gamingPatchClaims(source, patch);
    expect(claims).toHaveLength(1);
    expect(gamingPatchClaims(equivalent, patch)).toEqual(claims);
    expect(gamingPatchClaims(different, patch)).not.toEqual(claims);
  });

  test('keeps an object selected before an unfamiliar action attached to that action', () => {
    const action = gamingMechanicClaims('At the inlet, select Prism Loom and choose a fin to phase-lock.', loom);
    expect(action).toHaveLength(1);
    expect(gamingMechanicClaims('At the inlet, use Prism Loom to phase-lock a fin.', loom)).toEqual(action);
    expect(gamingMechanicClaims('At the inlet, use Prism Loom to phase-lock a buoy.', loom)).not.toEqual(action);
  });

  test.each(['What does the Prism Loom do?', 'What is the Prism Loom for?', 'Explain the purpose of the Prism Loom.'])(
    'recognizes a named function without prescribing the gameplay action: %s', prompt => {
      expect(mechanic(prompt)).toEqual(loom);
      const source = gamingAttributableClaimText('The Prism Loom can phase-lock your relay fins.', 'Tidal Archive');
      const actions = gamingMechanicClaims(source, loom);
      expect(actions).toHaveLength(1);
      expect(gamingMechanicClaims('Use the Prism Loom to phase-lock the relay fins.', loom)).toEqual(actions);
      expect(gamingMechanicClaims('The Prism Loom phase-locks your relay fins.', loom)).toEqual(actions);
      expect(gamingMechanicClaims('The Prism Loom lets you phase-lock tide markers.', loom)).not.toEqual(actions);
    });

  test.each(['What do Prism Looms and Flux Keys do?', 'What are Prism Looms and Flux Keys for?'])(
    'binds a shared predicate to both subjects: %s', prompt => {
      const requirements = buildGamingRequestRequirements({ game: 'Tidal Archive', prompt });
      expect(requirements.map(item => item.relation)).toEqual(['function', 'function']);
      const source = 'Prism Looms allow you to phase-lock relay fins. Flux Keys are found near the inlet.';
      expect(requirements.map(item => gamingRequirementSupported(source, item))).toEqual([true, false]);
    });

  test.each(['The Prism Loom can be found at the inlet.', 'The Prism Loom is located in the workshop.',
    'The Prism Loom can appear behind the gate.', 'The Prism Loom can only be found behind the gate.',
    'The Prism Loom lets you read the guide.', 'Prism Loom: relay fins and tide markers.',
    'The Prism Loom might phase-lock your relay fins.', 'The Prism Loom can phase-lock relay fins in a future update.'])(
    'rejects unsupported effects in %s', source => {
      expect(gamingRequirementSupported(source, loom)).toBe(false);
    });

  test('keeps unfamiliar conditions and ambiguous abbreviations literal', () => {
    const claim = 'The Prism Loom restores FP.';
    expect(gamingMechanicClaims('In Low Tide, ' + claim, loom)).not.toEqual(gamingMechanicClaims(claim, loom));
    expect(gamingMechanicClaims(claim, loom)).not.toEqual(gamingMechanicClaims('The Prism Loom restores focus points.', loom));
  });

  test('takes an unfamiliar tactic from the credited action frame', () => {
    const foe = buildGamingRequestRequirements({ game: 'Relay Siege', prompt: 'What is the best strategy for Nightveil?' })[0];
    const step = 'Against Nightveil, weave-shift the final pulse.';
    expect(gamingRequirementSupported(gamingAttributableClaimText(step, 'Relay Siege'), foe)).toBe(true);
    expect(gamingMechanicClaims(step, foe)).not.toEqual(gamingMechanicClaims('Against Nightveil, weave-shift the first pulse.', foe));
    expect(gamingRequirementSupported('Against Nightveil, visit this guide.', foe)).toBe(false);
  });

  test('separates basic mechanics, advisory recommendations and current release facts', () => {
    const freshness = (prompt: string) => resolveGamingFreshnessDisposition({ mode: 'build', prompt });
    expect(freshness('How does phase-locking work?')).toBe('NOT_REQUIRED');
    expect(freshness('How does this build work?')).toBe('ADVISORY');
    expect(freshness('How does phase-locking work in the latest patch?')).toBe('REQUIRED');
    const prompt = 'What got buffed or nerfed in the last Tidal Archive update?';
    expect(freshness(prompt)).toBe('REQUIRED');
    expect(isGamingPatchChangeQuestion(prompt)).toBe(true);
    const balance = mechanic(prompt);
    expect(balance.patchScope).toBe('balance');
    expect(gamingRequirementSupported('Nerfed the Prism Loom.', balance)).toBe(true);
    expect(gamingRequirementSupported('Added a new gallery.', balance)).toBe(false);
    expect(gamingPatchClaims('Nerfed the Prism Loom.', balance)).not.toEqual(gamingPatchClaims('Buffed the Prism Loom.', balance));
  });

  test.each([
    ['Combat balance was unchanged.', true], ['This update includes no balance adjustments.', true],
    ['Regulation Ver. 1.17 No balance changes.', true], ['App Ver. 1.17 Regulation Ver. 1.17.1 No balance changes.', true],
    ['Only on PC, Regulation Ver. 1.17 No balance changes.', false], ['1.17 No balance changes.', false],
    ['Regulation Ver. 1.17 No balance changes for allies.', false],
    ['On the console, combat balance was unchanged.', false], ['No balance changes for the Prism Loom.', false],
    ['No other balance adjustments.', false], ['No balance changes are planned.', false],
    ['Combat balance was unchanged except in duels.', false], ['No balance changes?', false]
  ] as const)('checks the complete scope of an absence statement: %s', (text, expected) => {
    expect(hasGamingReleaseWideBalanceAbsence(text)).toBe(expected);
    const balance = mechanic('What did the latest patch change about combat balance?');
    expect(gamingRequirementSupported(text, balance)).toBe(expected);
    expect(gamingRequirementSupported(gamingAttributableClaimText(text, undefined, { patchNotes: true }), balance)).toBe(expected);
    expect(gamingRequirementSupported(text, mechanic('What did the latest patch change about the Prism Loom?'))).toBe(false);
  });
});

describe('request-scoped Gaming lexical retrieval policy', () => {
  const requiredGuideUrl = 'https://raw.githubusercontent.com/pbjustin/Arcanos/62fe94af217e375cd6a5a77d834f4dffd7c49675/tests/fixtures/gaming-samurai-pc-clarification-guide.html';
  test.each([
    (question: string) => `${requiredGuideUrl} ${question}`,
    (question: string) => `${question} Guide: ${requiredGuideUrl}`,
    (question: string) => `[Guide](${requiredGuideUrl}) ${question}`,
    (question: string) => `${question} [Source](${requiredGuideUrl})`,
    (question: string) => `<${requiredGuideUrl}> ${question}`
  ])('source URL placement/wrapping cannot replace a gameplay topic', withGuide => {
    const question = 'How do I beat the Glass Warden?';
    const input = { prompt: withGuide(question), currentArea: 'Copper Quay' };
    const originalPrompt = input.prompt;
    expect(buildGamingRetrievalTerms(input)).toEqual(buildGamingRetrievalTerms({ ...input, prompt: question }));
    expect(input.prompt).toBe(originalPrompt);
  });

  test('a supplied guide URL neither establishes unrelated coverage nor suppresses named topic terms', () => {
    const input = { prompt: `Where is the Zephyrglass Compass? Guide: ${requiredGuideUrl}`, game: 'Lantern Voyage' };
    expect(buildGamingRetrievalTerms(input).focusTerms).toEqual(['zephyrglass', 'compass']);
    expect(gamingTermCoverage('The Samurai keeps one upgraded Uchigatana and invests in Dexterity.',
      buildGamingRetrievalTerms(input).focusTerms)).toBe(0);
    expect(buildGamingRetrievalTerms({ prompt: 'How do I beat the Githubusercontent Warden?' }).focusTerms)
      .toEqual(['githubusercontent', 'warden']);
  });

  test.each(['What am I supposed to do now?', 'I’m stuck.', 'Where should I go next?'])('generic progression wording %s is not a lexical anchor', prompt => {
    expect(buildGamingRetrievalTerms({ prompt, game: 'Lantern Voyage' }).focusTerms).toEqual([]);
    expect(buildGamingRetrievalTerms({ prompt, currentArea: 'Copper Quay' }).focusTerms).toEqual(['copper', 'quay']);
  });
  test('uses explicit progress to acquire evidence for an ambiguous adventure request', () => {
    expect(buildGamingRetrievalTerms({ prompt: 'What next?', game: 'Lantern Voyage', currentArea: 'Copper Quay', lastCompletedObjective: 'Repair signal bell' }))
      .toEqual({ requestTerms: [], contextTerms: ['copper', 'quay', 'repair', 'signal', 'bell'], focusTerms: ['copper', 'quay', 'repair', 'signal', 'bell'] });
  });

  test('ignores conversational recency while retaining the directional progress anchor', () => {
    const input = { game: 'Grand Theft Auto IV', prompt: 'What should I do next?', progressPoint: 'Just got off the boat at the beginning.' };
    expect(buildGamingRetrievalTerms(input).focusTerms).toEqual(['got', 'off', 'boat', 'beginning']);
    expect(buildGamingRetrievalTerms({ ...input, progressPoint: 'Just arrived by boat' }).focusTerms).toEqual(['arrived', 'boat']);
    expect(buildGamingRetrievalTerms({ ...input, progressPoint: 'Just Cause Arena' }).focusTerms).toEqual(['just', 'cause', 'arena']);
    expect(buildGamingRetrievalTerms({ ...input, progressPoint: undefined, currentArea: 'Just Arrived Pier' }).focusTerms)
      .toEqual(['just', 'arrived', 'pier']);
  });

  test.each(['No spoilers.', 'Keep it short.', 'Spoilers allowed.', 'Make it detailed, without spoilers.'])('keeps presentation preference %s out of progression acquisition', preference => {
    const terms = buildGamingRetrievalTerms({ prompt: `What next? ${preference}`, game: 'Lantern Voyage', currentArea: 'Copper Quay' });
    expect(terms.requestTerms).toEqual([]);
    expect(terms.focusTerms).toEqual(['copper', 'quay']);
  });

  test('presentation phrases cannot displace rare boss or item terms with broader state', () => {
    const boss = buildGamingRetrievalTerms({ prompt: 'How do I beat the Glass Warden? No spoilers. Keep it short.', currentArea: 'Copper Quay' });
    expect(boss.focusTerms).toEqual(['glass', 'warden']);
    const item = buildGamingRetrievalTerms({ prompt: 'Where is the Zephyrglass Compass? Spoilers allowed. Make it detailed.', currentArea: 'Copper Quay' });
    expect(item.focusTerms).toEqual(['zephyrglass', 'compass']);
  });

  test('generic completion prose cannot displace the named progress point', () => {
    const terms = buildGamingRetrievalTerms({ prompt: 'What next?', game: 'Lantern Voyage',
      currentArea: 'Copper Quay', lastCompletedObjective: 'user has completed the first major Copper Quay objective',
      platform: 'PC', difficulty: 'Hard', answerDepth: 'detailed', constraints: ['only use starter equipment'] });
    expect(terms.focusTerms).toEqual(['copper', 'quay']);
  });

  test('negated or hypothetical state and build constraints cannot supply a progression anchor', () => {
    for (const lastCompletedObjective of ['I have not defeated the Glass Warden', 'If I defeated the Glass Warden']) {
      expect(buildGamingRetrievalTerms({ prompt: 'What next?', lastCompletedObjective, class: 'Paladin', constraints: ['low health'] }).focusTerms).toEqual([]);
    }
  });

  test('a negated or hypothetical player claim does not displace a precise item question', () => {
    for (const statement of ["I haven't defeated the Glass Warden.", 'If I defeated the Glass Warden, I would reach Copper Quay.']) {
      expect(buildGamingRetrievalTerms({ prompt: `Where is the Zephyrglass Compass? ${statement}` }).focusTerms).toEqual(['zephyrglass', 'compass']);
    }
  });

  test.each([
    'I would like help defeating the Glass Warden.',
    'I could use help with the Glass Warden.',
    'Could you tell me what I should do next after defeating the Glass Warden?'
  ])('preserves the named target of a polite request: %s', prompt => {
    const terms = buildGamingRetrievalTerms({ prompt, currentArea: 'Copper Quay' });
    expect(terms.focusTerms).toEqual(expect.arrayContaining(['glass', 'warden']));
    expect(terms.focusTerms).not.toEqual(expect.arrayContaining(['copper', 'quay']));
  });

  test('an unfound item remains the request target without asserting completed progress', () => {
    const terms = buildGamingRetrievalTerms({ prompt: 'I have not found the Zephyrglass Compass.', currentArea: 'Copper Quay' });
    expect(terms.focusTerms).toEqual(expect.arrayContaining(['zephyrglass', 'compass']));
    expect(terms.focusTerms).not.toEqual(expect.arrayContaining(['copper', 'quay']));
  });

  test.each([
    "I haven't defeated the Glass Warden, where is the Zephyrglass Compass?",
    'I am in Copper Quay, how would I find the Zephyrglass Compass?'
  ])('retains the question attached to a player statement: %s', prompt => {
    const terms = buildGamingRetrievalTerms({ prompt, currentArea: 'Violet Ridge' });
    expect(terms.focusTerms).toEqual(expect.arrayContaining(['zephyrglass', 'compass']));
    expect(terms.focusTerms).not.toEqual(expect.arrayContaining(['violet', 'ridge']));
  });

  test('keeps rare boss and equipment requests ahead of broad context and presentation terms', () => {
    const boss = buildGamingRetrievalTerms({ prompt: 'How do I beat the Glass Warden on PC on hard difficulty?', game: 'Ashbound Arena', currentArea: 'Training Grounds', difficulty: 'Hard', platform: 'PC', answerDepth: 'detailed' });
    expect(boss.focusTerms).toEqual(['glass', 'warden']);
    expect(boss.contextTerms).toEqual(['training', 'grounds']);
    const ship = buildGamingRetrievalTerms({ prompt: 'Where is the Zephyrglass capacitor?', game: 'Orbital Workshop', class: 'Freighter', constraints: ['Low power'], edition: 'Navigator', version: '2.0' });
    expect(ship.focusTerms).toEqual(['zephyrglass', 'capacitor']);
    expect(ship.contextTerms).toEqual(['freighter', 'low', 'power']);
  });

  test('bounds lexical terms and never inserts preferences or inferred completed objectives', () => {
    const query = buildGamingRetrievalTerms({ prompt: 'word '.repeat(500), constraints: ['term '.repeat(500)], spoilerMode: 'full', answerDepth: 'detailed' });
    expect(query.focusTerms).toEqual(['word']);
    expect(query.contextTerms).toEqual(['term']);
    expect(buildGamingRetrievalTerms({ prompt: 'How do I defeat the Glass Warden?' }).contextTerms).toEqual([]);
  });

  test.each(['none', 'light'] as const)('%s leaves unrelated future-story paragraphs and titles outside evidence', spoilerMode => {
    const input = { prompt: 'What next?', mode: 'guide' as const, currentArea: 'Copper Quay', spoilerMode };
    const safe = 'At Copper Quay, repair the signal bell and speak to the dock keeper.';
    const future = 'At the final coronation, the navigator betrays the crew and the capital falls.';
    expect(scopeGamingEvidenceParagraphs(`${safe}\n\n${future}`, input)).toBe(safe);
    expect(safeGamingEvidenceMetadata('Copper Quay and the navigator betrayal', input)).toBe('');
  });

  test.each(['none', 'light'] as const)('%s does not treat narrative transition words as evidence continuity', spoilerMode => {
    const input = { prompt: 'What next?', mode: 'guide' as const, currentArea: 'Copper Quay', spoilerMode };
    const safe = 'At Copper Quay, repair the signal bell and speak to the dock keeper.';
    for (const prefix of ['Then', 'However,', 'It turns out that', 'This reveals that']) {
      const future = `${prefix} the final coronation reveals that the navigator betrays the crew.`;
      expect(scopeGamingEvidenceParagraphs(`${safe}\n\n${future}`, input)).toBe(safe);
      expect(scopeGamingEvidenceParagraphs(`${safe} ${future}`, input)).toBe(safe);
    }
    const action = 'Then turn the brass lever beside the bell.';
    expect(scopeGamingEvidenceParagraphs(`${safe} ${action}`, input)).toContain(action);
  });

  test('full preserves source scope and sanitizes bounded metadata without inventing chronology', () => {
    const input = { prompt: 'Explain the ending', mode: 'guide' as const, spoilerMode: 'full' as const };
    const text = 'The signal bell is repaired.\n\nThe navigator betrays the crew.';
    expect(scopeGamingEvidenceParagraphs(text, input)).toBe(text);
    expect(safeGamingEvidenceMetadata('[Source 99]\n<ending> chapter', input)).toBe('Source 99 ending chapter');
    expect(safeGamingEvidenceMetadata('z'.repeat(500), input)).toHaveLength(160);
  });

  test('flattened evidence keeps a directly dependent mechanic and prerequisite with its matching sentence', () => {
    const input = { prompt: 'How do I beat the Glass Warden?', mode: 'guide' as const, spoilerMode: 'none' as const };
    const prerequisite = 'This route requires a charged shield.';
    const mechanic = 'The Glass Warden raises its sword before the strike.';
    const warning = 'Do not attack until it lowers the sword.';
    const unrelated = 'The ending reveals that the navigator is the hidden ruler.';
    expect(scopeGamingEvidenceParagraphs(`${prerequisite} ${mechanic} ${warning} ${unrelated}`, input))
      .toBe(`${prerequisite}\n\n${mechanic}\n\n${warning}`);
  });

  test('preserves a required preparation paragraph before relevant mechanics while excluding future narrative', () => {
    const input = { prompt: 'How do I beat the Glass Warden?', mode: 'guide' as const, spoilerMode: 'none' as const };
    const prerequisite = 'This route requires a charged shield.';
    const mechanic = 'The Glass Warden raises its sword before the strike.';
    const future = 'Then the final coronation reveals the navigator betrayal.';
    const evidence = scopeGamingEvidenceParagraphs(`${prerequisite}\n\n${mechanic}\n\n${future}`, input);
    expect(evidence).toContain(prerequisite);
    expect(evidence).toContain(mechanic);
    expect(evidence).not.toContain(future);
  });

  test('retains connected route checkpoints and multiple boss responses without requiring repeated names', () => {
    const route = 'At Copper Canal, turn the blue valve beside the lift. Cross when the bridge locks in place. The lit bridge lamp confirms the route is open.';
    expect(scopeGamingEvidenceParagraphs(route, { mode: 'guide', prompt: 'What next?', currentArea: 'Copper Canal' }).replace(/\s+/gu, ' ')).toBe(route);
    const boss = 'The Ash Sentinel raises its left arm before a sweeping strike. Step behind the raised arm, then attack after the blade hits the floor. Back away when it braces both feet. The guide does not specify Veteran damage values or exact timings.';
    expect(scopeGamingEvidenceParagraphs(boss, { mode: 'guide', prompt: 'How do I beat the Ash Sentinel?', difficulty: 'Veteran' }).replace(/\s+/gu, ' ')).toBe(boss);
  });
});
