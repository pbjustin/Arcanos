import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { Ajv } from 'ajv';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { chatGptGamingSchemas, CHATGPT_GAMING_TOOL_NAMES } from '@arcanos/protocol/chatgptGaming';
import { isGamingMcpInput, isGamingMcpOutput, gamingMcpTools } from '../src/shared/chatgpt/gamingMcpContract.js';

import { GAMING_HYBRID_LIMITS, GAMING_HYBRID_V2_LIMITS, GAMING_HYBRID_RELEASED_CONTRACT_VERSION, gamingHybridQuerySchema, gamingHybridCandidatesSchema } from '../src/shared/gaming/gamingHybridContract.js';

const openapi = JSON.parse(readFileSync(new URL('../contracts/arcanos_gaming.openapi.v1.json', import.meta.url), 'utf8'));
const contract = JSON.parse(readFileSync(new URL('../packages/protocol/schemas/v1/tools/arcanos-gaming/contract.schema.json', import.meta.url), 'utf8'));
const gamingInputSchemaValidator = new Ajv({ strict: true, validateFormats: false });
// Do not rely on Ajv's draft-07 compatibility extension when checking MCP discovery.
const mcpSchemaValidator = new Ajv2020({ strict: true, validateFormats: false }).removeKeyword('dependencies');
describe('Gaming MCP contracts preserve the service contract', () => {
  it('selects released v2 for normal traffic while explicitly retaining legacy v1', () => {
    expect(GAMING_HYBRID_RELEASED_CONTRACT_VERSION).toBe('gaming-hybrid-v2');
    expect(openapi['x-arcanos-gaming-hybrid-contract-version']).toBe(GAMING_HYBRID_RELEASED_CONTRACT_VERSION);
    expect(gamingMcpTools.find(tool => tool.name === 'arcanos_gaming_hybrid_query')?.description)
      .toContain('released gaming-hybrid-v2');
    expect(gamingMcpTools.find(tool => tool.name === 'arcanos_gaming_hybrid_query')?.description)
      .toContain('explicit v1 supported');
    for (const contractVersion of ['gaming-hybrid-v1', GAMING_HYBRID_RELEASED_CONTRACT_VERSION]) {
      expect(gamingHybridQuerySchema.safeParse({ contractVersion, game: 'Elden Ring',
        mode: 'build', question: 'Samurai build', idempotencyKey: 'released-contract-fixture' }).success).toBe(true);
    }
    const instructions = readFileSync('docs/gpt/arcanos-gaming-hybrid-v2.instructions.md', 'utf8');
    expect(instructions).toContain('Released Gaming guide workflow: gaming-hybrid-v2.');
    expect(instructions).not.toMatch(/Proposed MCP instruction revision|Use only after the deployed backend supports/u);
    expect(instructions).toContain('Never silently downgrade failed v2');
  });
  it('keeps shared source definitions equal to Action 1.5.0, with local schema references', () => {
    expect(openapi.info.version).toBe('1.5.0');
    for (const [name, schema] of Object.entries(contract.$defs)) {
      if (name.startsWith('Mcp')) continue;
      expect(schema).toEqual(JSON.parse(JSON.stringify(openapi.components.schemas[name]).replaceAll('#/components/schemas/', '#/$defs/')));
    }
  });
  it('exposes exactly the requested fixed names, with no runtime selector inputs', () => {
    expect(CHATGPT_GAMING_TOOL_NAMES).toEqual(['arcanos_gaming_query', 'arcanos_gaming_canary', 'arcanos_gaming_hybrid_query',
      'arcanos_gaming_submit_candidates', 'arcanos_gaming_ingestion_status', 'arcanos_gaming_ingest_sources',
      'arcanos_gaming_refresh_sources', 'arcanos_gaming_ingest_candidates']);
    for (const name of CHATGPT_GAMING_TOOL_NAMES) {
      expect(chatGptGamingSchemas[name].input.additionalProperties).toBe(false);
      expect(chatGptGamingSchemas[name].output.additionalProperties).toBe(false);
      expect(JSON.stringify(chatGptGamingSchemas[name])).not.toContain('#/components/');
    }
  });
  it('permits gameplay role context while rejecting authority, module, host and token injection', () => {
    const input = { mode: 'build', prompt: 'Build for this class', game: 'Fixture Game', role: 'healer' };
    expect(isGamingMcpInput('arcanos_gaming_query', input)).toBe(true);
    for (const key of ['callerRole', 'scope', 'scopes', 'actorKey', 'bearerToken', 'backendHost', 'module', 'sessionId']) {
      expect(isGamingMcpInput('arcanos_gaming_query', { ...input, [key]: 'untrusted' })).toBe(false);
    }
  });
  it('requires affirmative consent and idempotency for every durable tool', () => {
    for (const name of ['arcanos_gaming_ingest_sources', 'arcanos_gaming_refresh_sources', 'arcanos_gaming_ingest_candidates'] as const) {
      const schema = chatGptGamingSchemas[name].input;
      expect(schema.required).toEqual(expect.arrayContaining(['idempotencyKey', 'storagePolicy', 'confirmStore']));
      expect((schema.properties as Record<string, unknown>).confirmStore).toEqual({ type: 'boolean', const: true });
    }
  });
  it('accepts optional storage classifications while preserving historical outputs and closed inputs', () => {
    const source = { submittedIndex: 0, status: 'stored', recordsCreated: 1, recordsUpdated: 0 };
    const output = { statusCode: 200, result: { ok: true, action: 'status',
      ingestionId: '30000000-0000-4000-8000-000000000001', status: 'completed',
      counts: { total: 1, queued: 0, succeeded: 1, rejected: 0, failed: 0, recordsCreated: 1, recordsUpdated: 0 },
      sources: [source], createdAt: '2026-11-07T12:00:00.000Z', updatedAt: '2026-11-07T12:00:01.000Z' } };
    expect(isGamingMcpOutput('arcanos_gaming_ingestion_status', output)).toBe(true);
    for (const classification of ['verified', 'stored_unverified', 'reference_only', 'needs_reassessment', 'rejected']) {
      expect(isGamingMcpOutput('arcanos_gaming_ingestion_status', { ...output, result: { ...output.result,
        sources: [{ ...source, classification, generationEligible: classification === 'verified', reasonCodes: ['SOURCE_CLASSIFIED'] }] } })).toBe(true);
    }
    for (const extra of [{ classification: 'trusted_by_caller' }, { generationEligible: 'true' }, { reasonCodes: Array(9).fill('SOURCE_CLASSIFIED') }]) {
      expect(isGamingMcpOutput('arcanos_gaming_ingestion_status', { ...output, result: { ...output.result,
        sources: [{ ...source, ...extra }] } })).toBe(false);
    }
    for (const code of ['RESOLVED_SOURCE_IDENTITY_MISMATCH', 'SOURCE_USE_RESTRICTED', 'SOURCE_INSTRUCTIONS_REJECTED',
      'APPROVED_CONTENT_CHANGED', 'APPROVED_ASSESSMENT_REQUIRED', 'APPROVED_APPLICABILITY_EXPIRED', 'EDITION_CONFLICT',
      'EXTRACTION_FAILED', 'STORAGE_FAILED']) {
      expect(isGamingMcpOutput('arcanos_gaming_ingestion_status', { ...output, result: { ...output.result,
        sources: [{ ...source, status: 'rejected', classification: 'rejected', generationEligible: false,
          reasonCodes: [code], error: { code, message: 'Sanitized source rejection.', retryable: false } }] } })).toBe(true);
    }
    const input = { game: 'Fixture Game', sourceUrls: ['https://guides.example.org/reference'],
      storagePolicy: 'ask_before_store', confirmStore: true, idempotencyKey: 'classification-input-fixture' };
    expect(isGamingMcpInput('arcanos_gaming_ingest_sources', input)).toBe(true);
    for (const key of ['classification', 'generationEligible', 'retainedApproval', 'hybridApproval', 'retainUnverified']) {
      expect(chatGptGamingSchemas.arcanos_gaming_ingest_sources.input.properties).not.toHaveProperty(key);
      expect(isGamingMcpInput('arcanos_gaming_ingest_sources', { ...input, [key]: true })).toBe(false);
    }
  });
  it('keeps catalog bounded and distinct from private instructions or registration', () => {
    const discovery = { jsonrpc: '2.0', id: '"'.repeat(64), result: { tools: gamingMcpTools } };
    expect(Buffer.byteLength(JSON.stringify(discovery))).toBeLessThan(92_160);
    expect(JSON.stringify(gamingMcpTools)).not.toMatch(/asdk_app_|ARCANOS_GAMING_SOURCE_ACCESS_TOKEN|arcanos:tutor/u);
  });

  it.each([
    ['arcanos_gaming_hybrid_query', {
      contractVersion: 'gaming-hybrid-v2', game: 'Elden Ring', question: 'How do I upgrade it?',
      idempotencyKey: 'connector-query-fixture',
      semanticAssistance: { version: 'gaming-semantic-v1', interpretation: 'Use the sword discussed earlier. ' }
    }],
    ['arcanos_gaming_hybrid_query', {
      contractVersion: 'gaming-hybrid-v2', game: 'Fixture Game', question: ' How does it work? ',
      idempotencyKey: 'connector-topic-fixture',
      semanticAssistance: { version: 'gaming-semantic-v2', topic: 'Moon Gate', evidenceRequirements: ['Activation conditions'] }
    }],
    ['arcanos_gaming_ingest_sources', {
      game: 'Elden Ring', sourceUrls: ['https://guides.example.org/reference'],
      storagePolicy: 'ask_before_store', confirmStore: true, idempotencyKey: 'connector-storage-fixture'
    }]
  ] as const)('advertises %s inputs compatible with whole-string connector validation', (name, input) => {
    const tool = gamingMcpTools.find(tool => tool.name === name)!;
    expect(isGamingMcpInput(name, input)).toBe(true);
    // The server uses search-style JSON Schema patterns. A connector may
    // require the entire value to match each advertised pattern.
    const serialized = JSON.stringify(tool.inputSchema, (key, value) =>
      key === 'pattern' ? `^(?:${String(value)})(?![\\s\\S])` : value);
    expect(gamingInputSchemaValidator.compile(JSON.parse(serialized))(input)).toBe(true);
  });
});


const workflowId = '4517e693-b592-43c8-a827-d4b74168c429';
const v2Query = { contractVersion: 'gaming-hybrid-v2', idempotencyKey: 'fixture-v2-query', question: 'Compare two routes', game: 'Fixture Game' };
const historicalInterpretationPattern = /^(?![\s\S]*[\p{Cc}\p{Cf}\p{Zl}\p{Zp}])[\s\S]*\S\s*$/u;
const canonicalHints = {
  interpretation: contract.$defs.GamingSemanticText,
  requiredSourceUrl: contract.$defs.GamingHybridQueryRequest.properties.semanticAssistance.properties.requiredSourceUrl
};
type PublishedPattern = { pattern: string; not: { pattern: string } };
const hybridInput = chatGptGamingSchemas.arcanos_gaming_hybrid_query.input;
const publishedHints = {
  interpretation: (hybridInput.$defs as { GamingSemanticText: PublishedPattern }).GamingSemanticText,
  requiredSourceUrl: (hybridInput.properties as {
    semanticAssistance: { properties: { requiredSourceUrl: PublishedPattern } }
  }).semanticAssistance.properties.requiredSourceUrl
};
const operationKey = (chatGptGamingSchemas.arcanos_gaming_hybrid_query.input.properties as {
  idempotencyKey: { pattern: string; not: { pattern: string } }
}).idempotencyKey;
const gamePattern = (chatGptGamingSchemas.arcanos_gaming_ingest_sources.input.properties as {
  game: { pattern: string }
}).game.pattern;
const titlePattern = (chatGptGamingSchemas.arcanos_gaming_query.output.$defs as {
  GamingSource: { properties: { title: { pattern: string } } }
}).GamingSource.properties.title.pattern;
const interpretationSchema = publishedHints.interpretation;
const responseFields = gamingMcpTools.flatMap(tool => {
  const definitions = tool.outputSchema.$defs as Record<string, { properties: { response: { pattern: string } } }>;
  return ['GamingResponseData', 'GamingHybridAnswer'].filter(key => definitions?.[key])
    .map(key => ({ name: tool.name, schema: definitions[key].properties.response }));
});
const responseCases = [
  ['', false], [' \n\t\u3000', false], ['...?!_', false], ['\u0301\u200d\ufe0f', false],
  ['\0\u202e\u{e0020}', false], ['\ud800', false], ['\u{10ffff}', false],
  ['Épée', true], ['\nあ\n', true], ['Ⅲ', true], ['٢', true], ['+', true],
  ['!!\u{20000}...', true], ['🎮', true], ['\u{1faea}', true]
] as const;
const publishedPatterns = new Set<string>();
JSON.stringify(gamingMcpTools, (key, value) => {
  if (key === 'pattern') publishedPatterns.add(value);
  return value;
});
const interpretationCases = [
  ['', false],
  [' \u00a0\u1680\u2007\u202f\u205f\u3000', false],
  [' \u00a0Épée\u3000の強化 🎮\u202f ', true],
  ['e\u0301', true],
  ['\u{20000}', true],
  ['x\0y', false],
  ['x\ty', false],
  ['x\ny', false],
  ['x\r\n', false],
  ['x\u0085', false],
  ['x\u00ad', false],
  ['x\u200d', false],
  ['x\u2028', false],
  ['x\u2029', false],
  ['x\u202e', false],
  ['\ufeffx', false],
  ['x\u{e0020}y', false]
] as const;
const v2Submission = { contractVersion: 'gaming-hybrid-v2', workflowId, idempotencyKey: 'fixture-v2-submit', expectedRevision: 1, // gitleaks:allow -- synthetic idempotency fixture, not a credential
  candidates: [{ url: 'https://guides.example.org/routes', claimedGame: 'Untrusted discovery hint' }] };
const v2Response = { statusCode: 200, result: { contractVersion: 'gaming-hybrid-v2', requestId: 'fixture-v2-result', workflowId,
  state: 'discovery_required', nextAction: 'search', reason: 'COVERAGE_INSUFFICIENT', sourceKnown: false, evidenceSelected: false,
  freshnessStatus: 'unverified', revision: 2, selectedCandidateIds: [], selectedEvidenceIds: [], coverageSatisfied: false,
  missingCoverage: ['alternate route'], gapAssessmentStatus: 'assessed', requirementSupport: [],
  discovery: { type: 'gameplay_evidence', round: 1, maxRounds: 2, maxCandidates: 3, searchQueries: ['Fixture Game alternate route guide'],
    continuationRequired: true, replacementAllowed: true, recoveryRemaining: 1, nextSubmissionCandidateLimit: 3,
    remainingTotalAcquisitionMs: 18_000, remainingCandidateUrls: 4 } } };

describe('explicit Gaming hybrid v2 contract compatibility', () => {
  it('compiles every advertised pattern in both ECMAScript Unicode modes', () => {
    for (const pattern of publishedPatterns) {
      const unicode = new RegExp(pattern, 'u');
      const sets = new RegExp(pattern, 'v');
      for (const sample of ['-a', 'a-b', 'a:b', 'a/b', '|', '🎮', 'https://example.org/a', 'https:///x']) {
        expect(sets.test(sample)).toBe(unicode.test(sample));
      }
    }
  });

  it.each(gamingMcpTools)('compiles both directions for $name in draft-07 and 2020-12', tool => {
    for (const schema of [tool.inputSchema, tool.outputSchema]) {
      for (const dialect of [gamingInputSchemaValidator, mcpSchemaValidator]) {
        expect(dialect.validateSchema(schema)).toBe(true);
        expect(dialect.compile(schema)({ untrusted: true })).toBe(false);
      }
    }
  });

  it('preserves the canonical letter, number or symbol rule in all four published responses', () => {
    expect(responseFields.map(field => field.name)).toEqual(['arcanos_gaming_query', 'arcanos_gaming_hybrid_query',
      'arcanos_gaming_submit_candidates', 'arcanos_gaming_ingest_candidates']);
    const canonical = new RegExp(contract.$defs.GamingHybridAnswer.properties.response.pattern, 'u');
    const published = new RegExp(responseFields[0].schema.pattern, 'u');
    expect(published.source).not.toContain('\\p{');
    for (const { schema } of responseFields) {
      expect(schema.pattern).toBe(responseFields[0].schema.pattern);
      for (const dialect of [gamingInputSchemaValidator, mcpSchemaValidator]) {
        const validate = dialect.compile(schema);
        for (const [text, accepted] of responseCases) expect(validate(text)).toBe(accepted);
      }
    }
    for (let point = 0; point <= 0x10ffff; point++) {
      const text = String.fromCodePoint(point);
      if (canonical.test(text) !== published.test(text)) throw new Error('response drift at U+' + point.toString(16));
    }
  });

  it('preserves the canonical semantic input character sets across the full Unicode range', () => {
    const checks = [
      ['interpretation', '', 'x'], ['interpretation', 'x', ''],
      ['requiredSourceUrl', 'https://', 'a.org'], ['requiredSourceUrl', 'https://a.org/', '']
    ] as const;
    for (const [field, prefix, suffix] of checks) {
      const canonical = new RegExp(canonicalHints[field].pattern, 'u');
      const published = new RegExp(publishedHints[field].pattern, 'u');
      expect(published.source).not.toContain('\\p{');
      for (let point = 0; point <= 0x10ffff; point++) {
        const text = prefix + String.fromCodePoint(point) + suffix;
        if (canonical.test(text) !== published.test(text)) throw new Error(field + ' drift at U+' + point.toString(16));
      }
    }
  }, 15_000);

  it('retains ECMAScript whitespace and strict end anchors for operation keys', () => {
    for (const pattern of [gamePattern, titlePattern]) {
      const matches = new RegExp(pattern, 'u');
      for (let point = 0; point <= 0x10ffff; point++) {
        const text = String.fromCodePoint(point);
        if (matches.test(text) !== /\S/u.test(text)) throw new Error('whitespace drift at U+' + point.toString(16));
      }
    }
    expect(isGamingMcpInput('arcanos_gaming_hybrid_query', { ...v2Query, idempotencyKey: 'valid-key\n' })).toBe(false);
  });

  const python = ['python3', 'python'].find(command => spawnSync(command, ['-I', '--version']).status === 0);
  (python ? it : it.skip)('compiles all advertised patterns in Python and checks semantic inputs and responses', () => {
    const check = spawnSync(python!, ['-I', '-c', [
      'import json, re, sys',
      'hints, patterns, response, cases, key_schema, nonblank = json.loads(sys.stdin.buffer.read())',
      'for pattern in patterns: re.compile(pattern)',
      'for text, accepted in cases: assert bool(re.search(response, text)) == accepted',
      'def accepts(schema, text):',
      '    return bool(re.search(schema["pattern"], text)) and not re.search(schema["not"]["pattern"], text)',
      'assert accepts(key_schema, "valid-key") and not accepts(key_schema, "valid-key\\n")',
      'for pattern in nonblank:',
      '    assert not re.search(pattern, "\\ufeff ")',
      '    assert re.search(pattern, "\\u0085") and re.search(pattern, "\\u001c")',
      'for key, good in [("interpretation", "  Épée 🎮 "), ("requiredSourceUrl", "https://example.org/guide")]:',
      '    assert accepts(hints[key], good)',
      '    for bad in ["\\n", "\\u202e", "\\U000e0020", "\\x00"]:',
      '        assert not accepts(hints[key], good + bad)',
      'assert not accepts(hints["interpretation"], "\\u3000 ")',
      'assert not accepts(hints["requiredSourceUrl"], "https:///x")'
    ].join('\n')], { input: JSON.stringify([publishedHints, [...publishedPatterns], responseFields[0].schema.pattern,
      responseCases, operationKey, [gamePattern, titlePattern]]), encoding: 'utf8' });
    expect([check.status, check.stderr]).toEqual([0, '']);
  });

  it('preserves historical interpretation validation in the advertised pattern and both backend gates', () => {
    const hybrid = gamingMcpTools.find(tool => tool.name === 'arcanos_gaming_hybrid_query');
    expect(hybrid?.inputSchema.properties).toMatchObject({
      semanticAssistance: { properties: {
        interpretation: { $ref: '#/$defs/GamingSemanticText' },
        topic: { $ref: '#/$defs/GamingSemanticText' },
        evidenceRequirements: { items: { $ref: '#/$defs/GamingSemanticText' } }
      } }
    });
    expect(interpretationSchema).toMatchObject({ maxLength: 400 });
    expect(JSON.stringify(publishedHints)).not.toMatch(/[\p{Bidi_Control}\p{Zl}\p{Zp}]/u);
    const currentPattern = new RegExp(interpretationSchema.pattern, 'u');
    for (const [interpretation, accepted] of interpretationCases) {
      const input = { ...v2Query, semanticAssistance: { version: 'gaming-semantic-v1', interpretation } };
      expect([currentPattern.test(interpretation), historicalInterpretationPattern.test(interpretation),
        isGamingMcpInput('arcanos_gaming_hybrid_query', input), gamingHybridQuerySchema.safeParse(input).success])
        .toEqual(Array(4).fill(accepted));
    }
  });

  const ripgrepError = spawnSync('rg', ['--version'], { encoding: 'utf8' }).error;
  const ripgrepAvailable = !(ripgrepError && 'code' in ripgrepError && ripgrepError.code === 'ENOENT');
  (ripgrepAvailable ? it : it.skip)('compiles all advertised patterns in Rust and checks response search semantics', () => {
    const match = (pattern: string, input: string) => spawnSync('rg', [
      '--no-config', '--engine=default', '--multiline', '--text', '--quiet', '--encoding', 'none', '--regexp', pattern, '-'
    ], { input, encoding: 'utf8' });
    for (const pattern of publishedPatterns) expect([0, 1]).toContain(match(pattern, 'fixture').status);
    for (const [text, accepted] of responseCases) {
      if (text === '\ud800') continue; // Rust receives UTF-8 scalar values.
      expect(match(responseFields[0].schema.pattern, text).status).toBe(accepted ? 0 : 1);
    }
    for (const pattern of [gamePattern, titlePattern]) {
      expect(match(pattern, '\ufeff ').status).toBe(1);
      expect(match(pattern, '\u0085').status).toBe(0);
    }
    const url = publishedHints.requiredSourceUrl;
    for (const suffix of ['', '\n', '\u200d', '\u{e0020}', '\\', '\u2028']) {
      const input = 'https://example.org/x' + suffix;
      const statuses = [match(url.pattern, input).status, match(url.not.pattern, input).status];
      expect(statuses).not.toContain(2);
      expect(statuses[0] === 0 && statuses[1] === 1).toBe(suffix === '');
    }
  }, 15_000);
  (ripgrepAvailable ? it : it.skip)('reproduces the historical Rust regex failure and matches the portable pattern', () => {
    function rustMatch(pattern: string, input: string) {
      // Test the complete raw input, including embedded newlines and any leading BOM.
      const result = spawnSync('rg', ['--no-config', '--engine=default', '--multiline', '--text', '--quiet',
        '--encoding', 'none',
        '--regexp', '\\A(?:' + pattern + ')\\z', '-'], { input, encoding: 'utf8' });
      if (result.error) throw result.error;
      return result;
    }
    const historical = rustMatch(historicalInterpretationPattern.source, 'Épée');
    expect(historical.status).toBe(2);
    expect(historical.stderr).toMatch(/look-around.*not supported/iu);
    for (const [interpretation, accepted] of interpretationCases) {
      expect(rustMatch(interpretationSchema.pattern, interpretation).status).toBe(accepted ? 0 : 1);
    }
  }, 15_000);

  it('preserves paired clarification fields in the MCP default schema dialect', () => {
    const validate = mcpSchemaValidator.compile(chatGptGamingSchemas.arcanos_gaming_hybrid_query.input);
    expect(validate(v2Query)).toBe(true);
    expect(validate({ ...v2Query, workflowId, expectedRevision: 0 })).toBe(true);
    expect(validate({ ...v2Query, workflowId })).toBe(false);
    expect(validate({ ...v2Query, expectedRevision: 0 })).toBe(false);
    expect(validate({ ...v2Query, contractVersion: 'gaming-hybrid-v1', workflowId, expectedRevision: 0 })).toBe(false);
  });

  it('opts into v2 without changing the v1 submission or acquisition limits', () => {
    expect(GAMING_HYBRID_LIMITS).toMatchObject({ discoveryRounds: 1, candidates: 3, candidateTimeoutMs: 12_000, currentnessRounds: 1 });
    expect(GAMING_HYBRID_V2_LIMITS).toMatchObject({ discoveryRounds: 2, candidates: 3, totalCandidateUrls: 6,
      candidateTimeoutMs: 12_000, totalCandidateTimeoutMs: 24_000, currentnessRounds: 1 });
    expect(isGamingMcpInput('arcanos_gaming_hybrid_query', v2Query)).toBe(true);
    expect(gamingHybridQuerySchema.safeParse(v2Query).success).toBe(true);
    expect(isGamingMcpInput('arcanos_gaming_submit_candidates', v2Submission)).toBe(true);
    expect(gamingHybridCandidatesSchema.safeParse(v2Submission).success).toBe(true);
    const { expectedRevision: _revision, ...withoutRevision } = v2Submission;
    for (const input of [withoutRevision, { ...v2Submission, expectedRevision: -1 }, { ...v2Submission, expectedRevision: 1.5 },
      { ...v2Submission, expectedRevision: '1' }, { ...v2Submission, contractVersion: 'gaming-hybrid-v3' },
      { ...v2Submission, candidates: Array(4).fill(v2Submission.candidates[0]) }]) {
      expect(isGamingMcpInput('arcanos_gaming_submit_candidates', input)).toBe(false);
      expect(gamingHybridCandidatesSchema.safeParse(input).success).toBe(false);
    }
    expect(isGamingMcpInput('arcanos_gaming_submit_candidates', { ...v2Submission, contractVersion: 'gaming-hybrid-v1' })).toBe(false);
    expect(isGamingMcpInput('arcanos_gaming_submit_candidates', { ...withoutRevision, contractVersion: 'gaming-hybrid-v1' })).toBe(true);
  });

  it('accepts bounded semantic assistance in v2 and preserves the original question', () => {
    const query = { ...v2Query, question: 'How do I make this thing hit harder?',
      semanticAssistance: { version: 'gaming-semantic-v1', interpretation: 'The player means the sword discussed earlier.' } };
    for (const input of [query, { ...query, semanticAssistance: { version: 'gaming-semantic-v1' } },
      ...['required', 'specific_source', 'current_patch', 'live_status'].map(evidenceNeed =>
        ({ ...query, semanticAssistance: { ...query.semanticAssistance, evidenceNeed } }))]) {
      expect(isGamingMcpInput('arcanos_gaming_hybrid_query', input)).toBe(true);
      expect(gamingHybridQuerySchema.parse(input)).toMatchObject({
        question: query.question, semanticAssistance: input.semanticAssistance
      });
    }
    expect(isGamingMcpInput('arcanos_gaming_hybrid_query', { ...query, contractVersion: 'gaming-hybrid-v1' })).toBe(false);
    expect(gamingHybridQuerySchema.safeParse({ ...query, contractVersion: 'gaming-hybrid-v1' }).success).toBe(false);
    for (const semanticAssistance of [
      {}, { version: 'gaming-semantic-v3' },
      ...['', '   ', 'context\naltered', 'context\u202ealtered', 'x'.repeat(401)].map(interpretation =>
        ({ ...query.semanticAssistance, interpretation })),
      { ...query.semanticAssistance, evidenceNeed: 'skip' },
      ...['authority', 'verifiedFacts', 'selectedEvidenceIds', 'completedObjectives', 'userScope', 'confirmStore', 'sources'].map(field =>
        ({ ...query.semanticAssistance, [field]: 'forged' }))
    ]) {
      const invalid = { ...query, semanticAssistance };
      expect(isGamingMcpInput('arcanos_gaming_hybrid_query', invalid)).toBe(false);
      expect(gamingHybridQuerySchema.safeParse(invalid).success).toBe(false);
    }
    expect(isGamingMcpInput('arcanos_gaming_query', {
      mode: 'guide', game: query.game, prompt: query.question, semanticAssistance: query.semanticAssistance
    })).toBe(false);
  });

  it.each([
    ['x'.repeat(399) + '\u{1F3AE}', true],
    ['x'.repeat(400) + '\u{1F3AE}', false],
  ])('counts interpretation length by Unicode code points (%#)', (interpretation, accepted) => {
    const input = { ...v2Query, semanticAssistance: { version: 'gaming-semantic-v1', interpretation } };
    expect(isGamingMcpInput('arcanos_gaming_hybrid_query', input)).toBe(accepted);
    const parsed = gamingHybridQuerySchema.safeParse(input);
    expect(parsed.success).toBe(accepted);
    if (parsed.success) expect(parsed.data).toMatchObject({ semanticAssistance: { interpretation } });
  });

  it('bounds semantic v2 hints and preserves the verbatim request across strict schema dialects', () => {
    const assistance = { version: 'gaming-semantic-v2', interpretation: 'Complete the station quest',
      topic: 'Night Shift', evidenceRequirements: ['Quest objective', 'Completion condition'], evidenceNeed: 'required' };
    const question = '  How do I finish “Night Shift”?\nUse live research and cite sources.  ';
    const query = { ...v2Query, question, semanticAssistance: assistance };
    const action = new Ajv2020({ strict: true, validateFormats: false });
    action.addSchema(openapi.components.schemas.GamingSemanticText, '#/components/schemas/GamingSemanticText');
    const validateAction = action.compile(openapi.components.schemas.GamingHybridQueryRequest);
    const validateMcp = mcpSchemaValidator.compile(hybridInput);
    const accepts = (input: unknown) => [validateAction(input), validateMcp(input),
      isGamingMcpInput('arcanos_gaming_hybrid_query', input), gamingHybridQuerySchema.safeParse(input).success];
    const limit = '🎮'.repeat(120);
    const instructions = readFileSync('docs/gpt/arcanos-gaming-semantic-assistance.instructions.md', 'utf8');
    const examples = Array.from(instructions.matchAll(/```json\s+([\s\S]*?)```/gu), match => JSON.parse(match[1]));
    expect(examples.length).toBeGreaterThanOrEqual(2);
    for (const semanticAssistance of [...examples, assistance, { version: assistance.version },
      { ...assistance, topic: limit, evidenceRequirements: Array(6).fill(limit) }]) {
      const input = { ...query, semanticAssistance };
      expect(accepts(input)).toEqual([true, true, true, true]);
      expect(gamingHybridQuerySchema.parse(input)).toMatchObject({ question, semanticAssistance, storagePolicy: 'transient_only' });
    }
    expect(accepts({ ...query, contractVersion: 'gaming-hybrid-v1' })).toEqual([false, false, false, false]);
    expect(accepts({ ...query, question: '  \n' })).toEqual([false, false, false, false]);
    for (const field of [{ topic: 'Night Shift' }, { evidenceRequirements: ['objective'] }]) {
      expect(accepts({ ...query, semanticAssistance: { version: 'gaming-semantic-v1', ...field } }))
        .toEqual([false, false, false, false]);
    }
    for (const bad of [
      { evidenceRequirements: [] }, { evidenceRequirements: Array(7).fill('objective') },
      ...['', '  ', 'line\n', 'hidden\u202e', limit + 'x', { verified: true }].flatMap(value =>
        [{ topic: value }, { evidenceRequirements: [value] }]),
      ...['authority', 'selectedEvidenceIds', 'coverageSatisfied', 'verifiedFacts', 'freshnessStatus', 'confirmStore',
        'storagePolicy', 'evidence', 'sourceText'].map(key => ({ [key]: true }))
    ]) {
      expect(accepts({ ...query, semanticAssistance: { ...assistance, ...bad } })).toEqual([false, false, false, false]);
    }
  });

  it('accepts one literal source reference alongside stricter freshness requirements', () => {
    const query = { ...v2Query, question: 'How does that guide compare to the current patch?' };
    for (const evidenceNeed of ['specific_source', 'current_patch', 'live_status']) {
      const semanticAssistance = { version: 'gaming-semantic-v1', evidenceNeed,
        requiredSourceUrl: 'https://guides.example.org/the-guide' };
      expect(isGamingMcpInput('arcanos_gaming_hybrid_query', { ...query, semanticAssistance })).toBe(true);
      expect(gamingHybridQuerySchema.parse({ ...query, semanticAssistance })).toMatchObject({
        question: query.question, semanticAssistance
      });
    }
    for (const requiredSourceUrl of [
      'guides.example.org/the-guide', 'ftp://guides.example.org/the-guide', 'https://',
      'https:///guides.example.org', 'https://guides.example.org/with space',
      'https://guides.example.org/a\n', 'https://guides.example.org/\u202e',
      'https://guides.example.org/a\\b', 'https://guides.example.org/' + 'a'.repeat(2_048),
      ['https://guides.example.org/the-guide']
    ]) {
      const input = { ...query, semanticAssistance: { version: 'gaming-semantic-v1', evidenceNeed: 'specific_source',
        requiredSourceUrl } };
      expect(isGamingMcpInput('arcanos_gaming_hybrid_query', input)).toBe(false);
      expect(gamingHybridQuerySchema.safeParse(input).success).toBe(false);
    }
  });

  it('represents a v2 model-knowledge answer without a citation-bearing output', () => {
    const answer = { response: 'Start by checking the upgrade menu.', sources: [], grounding: 'model_knowledge',
      provenance: 'arcanos-trinity', requestId: 'fixture-v2-result' };
    const result = { contractVersion: 'gaming-hybrid-v2', requestId: 'fixture-v2-result', state: 'answer_ready',
      nextAction: 'answer', reason: 'CONVERSATIONAL_ANSWER', sourceKnown: false, evidenceSelected: false,
      freshnessStatus: 'not_applicable', revision: 0, selectedCandidateIds: [], selectedEvidenceIds: [],
      coverageSatisfied: false, missingCoverage: [], gapAssessmentStatus: 'not_assessed', requirementSupport: [], answer };
    const output = { statusCode: 200, result };
    const withCitations = { ...output, result: { ...result,
      answer: { ...answer, sources: [{ url: 'https://guides.example.org/unverified' }] } } };
    const validateMcpOutput = mcpSchemaValidator.compile(chatGptGamingSchemas.arcanos_gaming_hybrid_query.output);
    expect(isGamingMcpOutput('arcanos_gaming_hybrid_query', output)).toBe(true);
    expect(isGamingMcpOutput('arcanos_gaming_hybrid_query', withCitations)).toBe(false);
    expect(validateMcpOutput(output)).toBe(true);
    expect(validateMcpOutput(withCitations)).toBe(false);
    const { grounding: _grounding, ...groundedAnswer } = withCitations.result.answer;
    expect(validateMcpOutput({ ...output, result: { ...result, answer: groundedAnswer } })).toBe(true);
    expect(isGamingMcpOutput('arcanos_gaming_hybrid_query', { ...output,
      result: { contractVersion: 'gaming-hybrid-v1', requestId: result.requestId, state: result.state, nextAction: result.nextAction,
        reason: result.reason, sourceKnown: false, evidenceSelected: false, freshnessStatus: result.freshnessStatus, answer } })).toBe(false);
  });

  it('rejects frontend authority, selected IDs, storage consent and budget fabrication', () => {
    for (const key of ['selectedCandidateIds', 'selectedEvidenceIds', 'authority', 'coverageSatisfied', 'freshnessStatus',
      'confirmStore', 'storagePolicy', 'replacementAllowed', 'remainingTotalAcquisitionMs', 'recoveryRemaining', 'actorKey']) {
      expect(isGamingMcpInput('arcanos_gaming_submit_candidates', { ...v2Submission, [key]: true })).toBe(false);
      expect(gamingHybridCandidatesSchema.safeParse({ ...v2Submission, [key]: true }).success).toBe(false);
    }
    for (const key of ['verified', 'selected', 'rawHtml', 'pageText', 'cookies', 'headers', 'expectedAnswer', 'origin']) {
      const input = { ...v2Submission, candidates: [{ ...v2Submission.candidates[0], [key]: 'untrusted' }] };
      expect(isGamingMcpInput('arcanos_gaming_submit_candidates', input)).toBe(false);
      expect(gamingHybridCandidatesSchema.safeParse(input).success).toBe(false);
    }
  });

  it('requires bounded backend selection, coverage and recovery diagnostics only in v2', () => {
    expect(isGamingMcpOutput('arcanos_gaming_submit_candidates', v2Response)).toBe(true);
    for (const key of ['revision', 'selectedCandidateIds', 'selectedEvidenceIds', 'coverageSatisfied', 'missingCoverage',
      'gapAssessmentStatus', 'requirementSupport']) {
      const result = { ...v2Response.result } as Record<string, unknown>; delete result[key];
      expect(isGamingMcpOutput('arcanos_gaming_submit_candidates', { ...v2Response, result })).toBe(false);
    }
    for (const [key, value] of [['recoveryRemaining', 2], ['nextSubmissionCandidateLimit', 4], ['remainingCandidateUrls', 7],
      ['remainingTotalAcquisitionMs', 24_001], ['round', 3], ['maxRounds', 3]]) {
      expect(isGamingMcpOutput('arcanos_gaming_submit_candidates', { ...v2Response, result: { ...v2Response.result,
        discovery: { ...v2Response.result.discovery, [key]: value } } })).toBe(false);
    }
    const legacy = { statusCode: 200, result: { contractVersion: 'gaming-hybrid-v1', requestId: 'fixture-legacy', state: 'discovery_required',
      nextAction: 'search', reason: 'EVIDENCE_REQUIRED', sourceKnown: false, evidenceSelected: false, freshnessStatus: 'unverified',
      discovery: { round: 0, maxRounds: 1, maxCandidates: 3, searchQueries: [] } } };
    expect(isGamingMcpOutput('arcanos_gaming_hybrid_query', legacy)).toBe(true);
    expect(isGamingMcpOutput('arcanos_gaming_hybrid_query', { ...legacy, result: { ...legacy.result, revision: 0 } })).toBe(false);
    expect(isGamingMcpOutput('arcanos_gaming_hybrid_query', { ...legacy, result: { ...legacy.result,
      discovery: { ...legacy.result.discovery, maxRounds: 2 } } })).toBe(false);
  });

  it('retains one separate currentness operation and bounded workflow-scoped observations', () => {
    const discovery = { ...v2Response.result.discovery, type: 'currentness_verification', maxRounds: 1, round: 0,
      replacementAllowed: false, acquisitionHints: [{ scope: 'url', target: 'https://guides.example.org/blocked',
        reasonCode: 'ACCESS_DENIED', observedAt: '2026-10-03T00:00:00.000Z', expiresAt: '2026-10-03T00:10:00.000Z' }] };
    const output = { ...v2Response, result: { ...v2Response.result, nextAction: 'verify_currentness', discovery } };
    expect(isGamingMcpOutput('arcanos_gaming_submit_candidates', output)).toBe(true);
    for (const change of [{ maxRounds: 2 }, { round: 2 }, { replacementAllowed: true },
      { acquisitionHints: [{ ...discovery.acquisitionHints[0], quality: 'verified' }] },
      { acquisitionHints: Array(7).fill(discovery.acquisitionHints[0]) }]) {
      expect(isGamingMcpOutput('arcanos_gaming_submit_candidates', { ...output, result: { ...output.result,
        discovery: { ...discovery, ...change } } })).toBe(false);
    }
  });

  it('preserves canonical validation after accounting for equivalent input and output patterns', () => {
    const canonical = contract.tools.arcanos_gaming_submit_candidates.output;
    expect(chatGptGamingSchemas.arcanos_gaming_submit_candidates.output.properties).toEqual(canonical.properties);
    const withoutDescriptions = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(withoutDescriptions);
      if (!value || typeof value !== 'object') return value;
      return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'description')
        .map(([key, child]) => [key, withoutDescriptions(child)]));
    };
    const inputPatterns = new Map([
      [gamePattern, '\\S'],
      ['^https://[\\s\\S]*$', '^https://']
    ]);
    for (const name of CHATGPT_GAMING_TOOL_NAMES) {
      for (const direction of ['input', 'output'] as const) {
        const published = chatGptGamingSchemas[name][direction];
        const schema = JSON.parse(JSON.stringify(published, (key, value) => {
          if (key === 'pattern') {
            if (typeof value === 'string' && value.includes(':\\x2d]')) return value.replaceAll(':\\x2d]', ':-]');
            if (direction === 'input') return inputPatterns.get(value) ?? value;
            if (value === responseFields[0].schema.pattern) return '[\\p{L}\\p{N}\\p{S}]';
            if (value === titlePattern) return '\\S';
          }
          if (typeof value?.pattern === 'string' && value.pattern.endsWith('$') && !inputPatterns.has(value.pattern)) {
            expect(value.not).toEqual({ pattern: '^[\\s\\S]*\\n$' });
            const { not: _not, ...rest } = value;
            if (key === 'GamingSemanticText') return { ...rest, pattern: canonicalHints.interpretation.pattern };
            return key === 'requiredSourceUrl' ? { ...rest, pattern: canonicalHints[key].pattern } : rest;
          }
          return value;
        })) as typeof published;
        const { $defs: definitions = {}, ...root } = schema;
        const declaration = contract.tools[name][direction];
        const canonicalRoot = declaration.$ref ? contract.$defs[declaration.$ref.split('/').at(-1)] : declaration;
        expect(withoutDescriptions(root)).toEqual(withoutDescriptions(canonicalRoot));
        for (const [definitionName, definition] of Object.entries(definitions as Record<string, unknown>)) {
          expect(withoutDescriptions(definition)).toEqual(withoutDescriptions(contract.$defs[definitionName]));
        }
      }
    }
  });
});
