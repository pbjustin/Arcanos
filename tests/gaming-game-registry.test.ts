import { describe, expect, it } from '@jest/globals';
import { GAMING_GAME_REGISTRY, validateGamingGameRegistry, resolveGamingRegistryGame,
  detectGamingRegistryAlias, normalizeGamingRegistryEdition, gamingRegistrySourceGameMatchesRequest,
  gamingRegistryAmbiguousScopeQualifier, gamingRegistryDistinctScopeQualifier, gamingRegistryRelatedScopeNames, readGamingRegistryEditionScope,
  gamingApplicabilityAssertionText } from '../src/shared/gaming/gamingGameRegistry.js';
import { extractGamingFreshnessMetadata } from '../src/shared/gaming/gamingFreshnessCore.js';

describe('plural possession preserves applicability inspection', () => {
  it.each([
    'Establish a colony in Elite Dangerous’ galactic legacy.',
    "Establish a colony in Elite Dangerous' galactic legacy.",
    'In this guide we’ll explain how to settle in Elite Dangerous’ outer systems.',
    'Equip the lantern in Dark Souls’ open world.'
  ])('does not mistake ordinary nominal possession for an open quotation: %s', text => {
    expect(gamingApplicabilityAssertionText(text, 'Elite Dangerous')).toEqual({ text, complete: true });
  });

  it.each([
    "In 'Elite Dangerous’ galactic legacy.",
    'In “Elite Dangerous’ galactic legacy.',
    'In Elite Dangerous’ “galactic legacy.',
    'Game: Elite Dangerous’ galactic legacy.',
    'This guide covers Elite Dangerous’ galactic legacy.',
    'In the game Elite Dangerous’ galactic legacy.',
    'In Elite Dangerous’ Remastered Edition.',
    'In Elite Dangerous’',
    'In Elite Dangerous ’ galactic legacy.',
    'In Elite Dangerous’’ galactic legacy.',
    "In Elite Dangerous’ outer systems; Platforms: 'PS5.",
    'In Elite Dangerous’ outer systems; Edition: “Legacy.'
  ])('keeps explicit declarations and malformed or unclosed quotations uncertain: %s', text => {
    expect(gamingApplicabilityAssertionText(text, 'Elite Dangerous').complete).toBe(false);
  });

  it('preserves source-global platform and edition fields after nominal possession', () => {
    const text = 'Establish a colony in Elite Dangerous’ outer systems. Platforms: PS5. Edition: Legacy.';
    const freshness = extractGamingFreshnessMetadata({ publicUrl: 'https://synthetic.example/colony', text,
      metadata: { title: 'Elite Dangerous colony guide' } }, { game: 'Elite Dangerous', platform: 'PC' });
    expect(freshness).toMatchObject({ platforms: ['PS5'], edition: 'Legacy' });
    expect(freshness.metadataUnverified).not.toBe(true);
    expect(gamingApplicabilityAssertionText(text, 'Elite Dangerous').text).toBe(text);
  });

  it('continues treating complete quoted gameplay and restrictions as references', () => {
    const text = 'The source quotes: “In Elite Dangerous’ outer systems. Platforms: PS5.”';
    const freshness = extractGamingFreshnessMetadata({ publicUrl: 'https://synthetic.example/colony', text,
      metadata: { title: 'Elite Dangerous colony guide' } }, { game: 'Elite Dangerous', platform: 'PC' });
    expect(gamingApplicabilityAssertionText(text, 'Elite Dangerous').complete).toBe(true);
    expect(freshness.platforms).toBeUndefined();
  });
});

describe('versioned game recognition is independent of acquired proof', () => {
  it('keeps stable identifiers, edition relationships and provenance in reviewed data', () => {
    expect(GAMING_GAME_REGISTRY.version).toBe('gaming-game-registry/v1');
    expect(GAMING_GAME_REGISTRY.revision).toBeTruthy();
    expect(resolveGamingRegistryGame('Diablo IV')?.id).toBe('diablo-4');
    expect(resolveGamingRegistryGame('World of Warcraft')?.provenance.references.length).toBeGreaterThan(0);
    expect(Object.isFrozen(GAMING_GAME_REGISTRY.games)).toBe(true);
  });
  it('recognizes GTA IV aliases without collapsing III, V, or an unspecified installment', () => {
    const game = 'Grand Theft Auto IV';
    for (const alias of ['GTA IV', 'GTA 4', 'Grand Theft Auto 4']) {
      expect(resolveGamingRegistryGame(alias)?.name).toBe(game);
      expect(gamingRegistrySourceGameMatchesRequest(alias, game)).toBe(true);
    }
    for (const other of ['GTA III', 'GTA 3', 'GTA V', 'GTA 5', 'GTA']) {
      expect(gamingRegistrySourceGameMatchesRequest(other, game)).toBe(false);
    }
  });

  it('selects the longest acquired leading title without collapsing relatives', () => {
    expect(detectGamingRegistryAlias('Elden Ring Nightreign guide', true)?.name).toBe('Elden Ring Nightreign');
    expect(detectGamingRegistryAlias('Minecraft Dungeons guide', true)?.name).toBe('Minecraft Dungeons');
    expect(gamingRegistrySourceGameMatchesRequest('Minecraft Dungeons', 'Minecraft')).toBe(false);
    expect(gamingRegistrySourceGameMatchesRequest('Elden Ring Nightreign', 'Elden Ring')).toBe(false);
    expect(gamingRegistrySourceGameMatchesRequest('Elden Ring Shadow of the Erdtree', 'Elden Ring')).toBe(false);
  });
  it('recognizes configured editions without deriving a requested edition or source trust', () => {
    expect(normalizeGamingRegistryEdition('Minecraft', 'Java Edition')).toBe('Java');
    expect(gamingRegistrySourceGameMatchesRequest('Minecraft Java Edition', 'Minecraft')).toBe(true);
    expect(gamingRegistrySourceGameMatchesRequest('Minecraft Java Edition Dungeons', 'Minecraft')).toBe(false);
    expect(gamingRegistryDistinctScopeQualifier('Minecraft', 'story-mode-guide')).toBe(true);
    expect(gamingRegistryDistinctScopeQualifier('Elden Ring', 'shadow-of-the-erdtree-guide')).toBe(true);
    expect(normalizeGamingRegistryEdition('Minecraft', 'Java Edition unsupported')).toBeUndefined();
  });
  it('reads "classic" joined to a sibling modifier as ambiguous, and every other release qualifier as explicit', () => {
    const game = 'Star Wars: The Old Republic';
    for (const suffix of ['classic-and-expert-venture-rewards', 'classic-or-expert-venture']) {
      expect(gamingRegistryDistinctScopeQualifier(game, suffix)).toBe(true);
      expect(gamingRegistryAmbiguousScopeQualifier(game, suffix)).toBe(true);
    }
    for (const suffix of ['classic', 'classic-guide', 'classic-venture-rewards', 'classic-and', 'classic-and-remastered-rewards',
      'classic-and-2-rewards', 'classic-or-ii', 'remastered-and-expert-rewards', '2-and-expert-rewards', 'expert-venture-rewards']) {
      expect(gamingRegistryAmbiguousScopeQualifier(game, suffix)).toBe(false);
    }
    // A reviewed release name stays explicit however the title continues.
    const configured = validateGamingGameRegistry({ version: 'gaming-game-registry/v1', revision: 'test-v1', games: [{
      id: 'synthetic-workshop', name: 'Synthetic Workshop', aliases: [], related: [], platforms: [],
      editions: [{ id: 'classic', name: 'Classic', kind: 'edition', aliases: [], platforms: [] }],
      provenance: { reviewedAt: '2026-12-21', references: ['tests/gaming-game-registry.test.ts'] },
    }] });
    expect(gamingRegistryAmbiguousScopeQualifier('Synthetic Workshop', 'classic-and-expert-rewards', configured)).toBe(false);
    expect(gamingRegistryAmbiguousScopeQualifier('Unregistered Game', 'classic-and-expert-rewards', configured)).toBe(true);
  });
  it('uses related-title data for direct scope qualifiers without inventing relations', () => {
    expect(gamingRegistryRelatedScopeNames('Minecraft')).toEqual(expect.arrayContaining(['Minecraft Dungeons', 'Dungeons', 'Minecraft Story Mode', 'Story Mode']));
    expect(gamingRegistryRelatedScopeNames('Elden Ring')).toEqual(expect.arrayContaining(['Elden Ring Nightreign', 'Nightreign']));
    expect(gamingRegistryRelatedScopeNames('Lantern Vale')).toEqual([]);
    expect(gamingRegistryRelatedScopeNames('Portal 2')).toEqual([]);
  });
  it.each(['Lantern Vale', 'Orbit Orchard'])('leaves unknown title %s unregistered', title => {
    expect(resolveGamingRegistryGame(title)).toBeUndefined();
    expect(detectGamingRegistryAlias(`${title} guide`)).toBeUndefined();
    expect(gamingRegistrySourceGameMatchesRequest(title, title)).toBe(true);
    expect(readGamingRegistryEditionScope({ text: `Game: ${title}.` }, title)).toEqual({ status: 'none', exclusive: false });
  });
  it('does not erase edition contradictions or quote/reference qualifiers', () => {
    expect(readGamingRegistryEditionScope({ text: 'Edition: Java. Edition: Bedrock.' }, 'Minecraft').status).toBe('conflict');
    expect(readGamingRegistryEditionScope({ text: 'Unlike in Minecraft Java, this discussion is historical.' }, 'Minecraft').status).toBe('none');
    expect(readGamingRegistryEditionScope({ text: 'In Minecraft Java, use the acquired crafting recipe.' }, 'Minecraft'))
      .toMatchObject({ status: 'verified', edition: 'Java' });
  });
  it('reads acquired expansion membership tied to the leading subject and its game', () => {
    const metadata = { headings: 'Great Katana | How to get it' };
    const text = 'Great Katana The Great Katana is a Great Katana in Elden Ring. It is part of Shadow of the Erdtree, found in Gravesite Plain.';
    expect(readGamingRegistryEditionScope({ text, metadata }, 'Elden Ring'))
      .toEqual({ status: 'verified', edition: 'shadow of the erdtree', exclusive: false });
    expect(readGamingRegistryEditionScope({ text: text.replace('in Elden Ring.', 'in Elden Ring Nightreign.'), metadata },
      'Elden Ring').status).toBe('none');
    expect(readGamingRegistryEditionScope({ text: text.replace('The Great Katana', 'The Uchigatana'), metadata },
      'Elden Ring').status).toBe('none');
    expect(readGamingRegistryEditionScope({ text: text.replace('It is part', 'It is not part'), metadata },
      'Elden Ring').status).toBe('none');
    expect(readGamingRegistryEditionScope({ text: text.replace('It is part', 'For comparison, it is part'), metadata },
      'Elden Ring').status).toBe('none');
    expect(readGamingRegistryEditionScope({ text: text.replace('It is part of Shadow of the Erdtree, found in Gravesite Plain.',
      '“It is part of Shadow of the Erdtree.”'), metadata }, 'Elden Ring').status).toBe('none');
    expect(readGamingRegistryEditionScope({ text: `“${'reference '.repeat(80)}” ${text}`, metadata },
      'Elden Ring').status).toBe('none');
    expect(readGamingRegistryEditionScope({ text: 'Great Katana See the Shadow of the Erdtree guide for other weapons.',
      metadata: { ...metadata, title: 'Great Katana - Shadow of the Erdtree' } }, 'Elden Ring').status).toBe('none');
  });
  it('keeps the canonical edition when acquired expansion membership uses hyphens', () => {
    const text = 'Great Katana The Great Katana is a Great Katana in Elden Ring. It is part of Shadow-of-the-Erdtree.';
    expect(readGamingRegistryEditionScope({ text, metadata: { headings: 'Great Katana' } }, 'Elden Ring'))
      .toMatchObject({ status: 'verified', edition: 'shadow of the erdtree' });
  });
  it('checks later unquoted corrections without treating comparisons as contradictions', () => {
    const lead = 'Great Katana The Great Katana is a Great Katana in Elden Ring. It is part of Shadow of the Erdtree.';
    const read = (following: string) => readGamingRegistryEditionScope({ text: lead + following, metadata: { headings: 'Great Katana' } }, 'Elden Ring');
    expect(read(' The Great Katana isn’t part of Shadow-of-the-Erdtree.').status).toBe('conflict');
    expect(read(' It is part of the base game.').status).toBe('conflict');
    expect(read(' For comparison, it is not part of Shadow of the Erdtree.').status).toBe('verified');
    expect(read(' A reader wrote “It is not part of Shadow of the Erdtree.”').status).toBe('verified');
    expect(read(' For comparison, the Great Katana was never included in Shadow of the Erdtree.').status).toBe('verified');
    expect(read(' A reader wrote “Correction: The Great Katana was never part of Shadow of the Erdtree.”').status).toBe('verified');
    expect(read(' A reader wrote “Note: The Great Katana is not part of Shadow of the Erdtree.”').status).toBe('verified');
    expect(read(' “The Uchigatana appears here.” It is part of the base game.').status).toBe('unverified');
    expect(read(` ${'Additional notes. '.repeat(2_000)}Correction: The Great Katana is not part of Shadow of the Erdtree.`).status)
      .toBe('conflict');
  });
  it.each([
    ['However, the Great Katana is not part of Shadow of the Erdtree.', 'conflict'],
    ['Correction: The Great Katana is not part of Shadow of the Erdtree.', 'conflict'],
    ['Note: The Great Katana is not part of Shadow of the Erdtree.', 'conflict'],
    ['Correction: The Great Katana has never been part of Shadow of the Erdtree.', 'conflict'],
    ['Correction: The Great Katana was never part of Shadow of the Erdtree.', 'conflict'],
    ['Correction: The Great Katana was not part of Shadow of the Erdtree.', 'conflict'],
    ['Correction: The Great Katana wasn’t part of Shadow of the Erdtree.', 'conflict'],
    ['Correction: The Great Katana has not been part of Shadow of the Erdtree.', 'conflict'],
    ['Correction: The Great Katana was never included in Shadow of the Erdtree.', 'conflict'],
    ['Correction: The Great Katana does not belong to Shadow of the Erdtree.', 'conflict'],
    ['Correction: The Great Katana never belonged to Shadow of the Erdtree.', 'conflict'],
    ['Correction: The Great Katana is no longer a part of Shadow of the Erdtree.', 'conflict'],
    ['The Great Katana is a weapon in Elden Ring. It is part of the base game.', 'conflict'],
    ['The Uchigatana is part of the base game.', 'verified'],
    ['The Uchigatana is a different weapon in Elden Ring. It is part of the base game.', 'verified'],
    ['One of the two weapons is easier to obtain. It is part of the base game.', 'unverified'],
    ['The other weapon is a katana in Elden Ring. It is part of the base game.', 'unverified'],
    ['A weapon is a katana in Elden Ring. It is part of the base game.', 'unverified'],
    ['The Great Katana and the Uchigatana are different weapons in Elden Ring. It is part of the base game.', 'unverified'],
    ['However, the Great Katana is not part of Shadow of the', 'unverified'],
    ['Correction: The Great Katana is not part', 'unverified'],
    ['Correction: The Great Katana is not part of Shadow of the Erdtree?', 'unverified'],
    ['Correction: The Great Katana was not part of Shadow of the Erdtree at launch.', 'unverified'],
    ['For comparison, the Uchigatana is not part of Shadow of the Erdtree.', 'verified'],
  ])('reads later membership in context: %s', (following, expected) => {
    const lead = 'Great Katana The Great Katana is a Great Katana in Elden Ring. It is part of Shadow of the Erdtree.';
    expect(readGamingRegistryEditionScope({ text: `${lead} ${following}`, metadata: { headings: 'Great Katana' } },
      'Elden Ring').status).toBe(expected);
  });
  it('uses the same subject and truncation checks for a configured expansion', () => {
    const configured = validateGamingGameRegistry({ version: 'gaming-game-registry/v1', revision: 'test-v1', games: [{
      id: 'synthetic-workshop', name: 'Synthetic Workshop', aliases: [], related: [], platforms: [],
      editions: [
        { id: 'base-game', name: 'base-game', kind: 'base', aliases: ['Base game'], platforms: [] },
        { id: 'outer-isles', name: 'Outer Isles', kind: 'dlc', aliases: [], platforms: [] },
      ],
      provenance: { reviewedAt: '2026-10-10', references: ['tests/gaming-game-registry.test.ts'] },
    }] });
    const text = 'Copper Pike The Copper Pike is a polearm in Synthetic Workshop. It is part of Outer Isles.';
    const metadata = { headings: 'Copper Pike' };
    expect(readGamingRegistryEditionScope({ text, metadata }, 'Synthetic Workshop', configured))
      .toMatchObject({ status: 'verified', edition: 'Outer Isles' });
    expect(readGamingRegistryEditionScope({ text: `${text} The Tin Bow is a weapon in Synthetic Workshop. It is part of the base game.`, metadata },
      'Synthetic Workshop', configured).status).toBe('verified');
    const truncated = { text, metadata, metrics: { truncated: true } };
    expect(readGamingRegistryEditionScope(truncated, 'Synthetic Workshop', configured).status).toBe('unverified');
  });
});

describe('registry config is bounded reviewed literals', () => {
  it('rejects ambiguous aliases, executable fields and unsafe provenance', () => {
    const first = GAMING_GAME_REGISTRY.games[0];
    expect(() => validateGamingGameRegistry({ ...GAMING_GAME_REGISTRY,
      games: [first, { ...first, id: 'duplicate', name: 'Different', aliases: [first.name] }] })).toThrow();
    expect(() => validateGamingGameRegistry({ ...GAMING_GAME_REGISTRY, execute: 'grant authority' })).toThrow();
    expect(() => validateGamingGameRegistry({ ...GAMING_GAME_REGISTRY,
      games: [{ ...first, provenance: { ...first.provenance, references: ['secret\ntext'] } }] })).toThrow();
  });
  it('requires bounded, nonempty literal action alternatives for guide topics', () => {
    const game = resolveGamingRegistryGame('Grand Theft Auto IV')!;
    const [topic] = game.guideTopics!;
    for (const actions of [[], [{ verbs: ['open'], objects: [] }], [{ verbs: ['use', 'USE'], objects: ['item'] }],
      [{ verbs: ['use'], objects: ['item'], predicate: 'arbitrary code' }]]) {
      expect(() => validateGamingGameRegistry({ ...GAMING_GAME_REGISTRY, games: [{ ...game, guideTopics: [{ ...topic, actions }] }] }))
        .toThrow();
    }
  });

  it('supports an unrelated configured game with the same generic edition algorithm', () => {
    const configured = validateGamingGameRegistry({ version: 'gaming-game-registry/v1', revision: 'test-v1', games: [{
      id: 'configured-workshop-v1', name: 'Synthetic Workshop', aliases: ['Workshop Alpha'], related: [], platforms: ['PC'],
      editions: [{ id: 'desktop', name: 'Desktop', kind: 'edition', aliases: ['Desktop Edition'], platforms: ['PC'] },
        { id: 'handheld', name: 'Handheld', kind: 'edition', aliases: ['Handheld Edition'], platforms: ['Switch'] }],
      provenance: { reviewedAt: '2026-10-10', references: ['tests/gaming-game-registry.test.ts'] }
    }] });
    expect(resolveGamingRegistryGame('configured-workshop-v1', configured)?.name).toBe('Synthetic Workshop');
    expect(normalizeGamingRegistryEdition('Workshop Alpha', 'Desktop Edition', configured)).toBe('Desktop');
    expect(readGamingRegistryEditionScope({ text: 'In Synthetic Workshop Desktop, use the acquired recipe.' },
      'Workshop Alpha', configured)).toMatchObject({ status: 'verified', edition: 'Desktop' });
    expect(gamingRegistrySourceGameMatchesRequest('Synthetic Workshop Handheld', 'Workshop Alpha', configured)).toBe(true);
  });
});
