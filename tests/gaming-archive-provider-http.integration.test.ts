import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import Ajv2020 from 'ajv/dist/2020.js';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { gamingAcquisitionAxios } from './testUtils/gamingAcquisitionFixtures.js';
import type { TrinityWritingPipelineRequest } from '../src/core/logic/trinityWritingPipeline.js';
import {
  gamingArchiveGuideUrl, gamingArchiveStorageHost, gamingArchiveDerivativePath,
  gamingArchiveGuideText, gamingArchiveMetadata, gamingArchiveLandingHtml,
} from './testUtils/gamingArchiveFixtures.js';
import { SEMANTIC_AUDIT_FORMATS, semanticReviewResponseText, type AuthoredReading } from './testUtils/gamingSemanticJudgeModel.js';

const mockAxiosGet = jest.fn();
const mockProvider = jest.fn();
const mockAuditResponsesCreate = jest.fn();
const mockStoredContext = jest.fn();
const mockRouteGptRequest = jest.fn();
const mockResolveGptRouting = jest.fn();
/** The format of every reading and review request, in order. */
const auditFormats = () => mockAuditResponsesCreate.mock.calls.map(([payload]: any) => payload.text.format.name);
/** The evidence each of those requests was shown. */
const auditedPassages = () => mockAuditResponsesCreate.mock.calls.map(([payload]: any) =>
  JSON.parse(payload.input.find((message: any) => message.role === 'user').content[0].text).passages);
/** The writer's draft for the lantern guide, and how a careful reader judges it: each part of the question has its own sentence. */
const guideDraft = 'Before the first boss encounter, prepare healing items, equip a suitable weapon and save at the lantern checkpoint. '
  + 'Then follow the western path to the courtyard. [1]';
const guideReading: AuthoredReading = { statements: [
  { says: 'prepare healing items, equip a suitable weapon and save at the lantern checkpoint',
    evidence: ['prepare healing items, equip a suitable weapon, and save at the lantern checkpoint'] },
  { says: 'follow the western path to the courtyard', evidence: ['Follow the western path to the courtyard'] }
], request: [
  { text: 'Use the supplied guide to explain the lantern checkpoint route', status: 'ANSWERED', answeredBy: ['follow the western path to the courtyard'] },
  { text: 'and boss preparation.', status: 'ANSWERED', answeredBy: ['prepare healing items, equip a suitable weapon and save at the lantern checkpoint'] }
] };
let reading = guideReading;

jest.unstable_mockModule('axios', () => ({ default: gamingAcquisitionAxios(mockAxiosGet) }));
jest.unstable_mockModule('node:dns/promises', () => ({
  Resolver: class {
    async resolve4() { return ['93.184.216.34']; }
    async resolve6() { return []; }
    cancel() {}
  },
}));
jest.unstable_mockModule('@core/logic/trinityWritingPipeline.js', () => ({
  // Generation is synthetic. The reading of the evidence and both reviews of the draft run through the real
  // judge and the real Responses adapter against the actual extracted passages.
  runTrinityWritingPipeline: async (params: TrinityWritingPipelineRequest) => ({ ...await mockProvider(params) as { result: string },
    gamingPresentationPolicy: params.context.runOptions?.gamingPresentationPolicy }),
  applyTrinityGenerationInvariant: jest.fn(() => { throw new Error('Unexpected non-Gaming invocation'); }),
}));
jest.unstable_mockModule('@services/openai/clientBridge.js', () => ({
  getOpenAIClientOrAdapter: () => ({ client: { responses: { create: mockAuditResponsesCreate } } }),
  requireOpenAIClientOrAdapter: jest.fn(() => { throw new Error('Unexpected direct provider invocation'); }),
}));
jest.unstable_mockModule('@services/gamingSourceIngestion.js', () => ({ buildStoredGamingKnowledgeContext: mockStoredContext }));
jest.unstable_mockModule('@services/hrcWrapper.js', () => ({ evaluateWithHRC: jest.fn() }));
// The HTTP routing seam forwards to the real Gaming module below; no registry or persistent effects run.
jest.unstable_mockModule('../src/routes/_core/gptDispatch.js', () => ({
  resolveGptRouting: mockResolveGptRouting, routeGptRequest: mockRouteGptRequest,
}));
jest.unstable_mockModule('../src/platform/logging/gptLogger.js', () => ({
  logGptConnection: jest.fn(), logGptConnectionFailed: jest.fn(), logGptAckSent: jest.fn(),
}));
jest.unstable_mockModule('../src/services/systemState.js', () => ({
  executeSystemStateRequest: jest.fn(), SystemStateConflictError: class extends Error {},
}));

const { ArcanosGaming } = await import('../src/services/arcanos-gaming.js');
const { clearGamingRagCache } = await import('../src/services/gamingWebContext.js');
const { logger } = await import('../src/platform/logging/structuredLogging.js');
const { default: requestContext } = await import('../src/middleware/requestContext.js');
const { default: gptRouter } = await import('../src/routes/gptRouter.js');
const { default: errorHandler } = await import('../src/transport/http/middleware/errorHandler.js');

const contract = JSON.parse(readFileSync(join(process.cwd(), 'contracts/arcanos_gaming.openapi.v1.json'), 'utf8'));
const ajv = new Ajv2020({ strict: false, validateFormats: false });
ajv.addSchema(contract, 'gaming-archive-http');
const validateResponse = ajv.getSchema('gaming-archive-http#/components/schemas/GamingPublicResponse')!;
const envValues = {
  ARCANOS_GAMING_DISCOVERY_ENABLED: 'false', ARCANOS_GAMING_RAG_ENABLED: 'true',
  ARCANOS_GAMING_WEB_CONTEXT_CHARS: '5000', ARCANOS_GAMING_RAG_CHUNK_CHARS: '900',
  ARCANOS_GAMING_RAG_MAX_CHUNKS: '6', ARCANOS_GAMING_RAG_MAX_SOURCES: '4',
  ARCANOS_GAMING_CURATED_SOURCES_JSON: '[]',
};
let previousEnv: Record<string, string | undefined>;

function app() {
  const server = express();
  server.use(requestContext);
  server.use(express.json());
  server.use('/gpt', gptRouter);
  server.use(errorHandler);
  return server;
}

function query(guideUrl = gamingArchiveGuideUrl) {
  return request(app()).post('/gpt/arcanos-gaming').send({
    action: 'query', payload: {
      mode: 'guide', game: 'Kingdom Hearts HD 1.5 Remix',
      prompt: 'Use the supplied guide to explain the lantern checkpoint route and boss preparation.', guideUrl,
    },
  });
}

describe('Archive guide document reaches the Gaming provider and HTTP envelope', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    reading = guideReading;
    previousEnv = Object.fromEntries(Object.keys(envValues).map(key => [key, process.env[key]]));
    Object.assign(process.env, envValues);
    clearGamingRagCache();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    mockStoredContext.mockResolvedValue({ context: '', sources: [] });
    mockProvider.mockResolvedValue({ result: guideDraft });
    mockAuditResponsesCreate.mockImplementation(async (payload: any) => ({ id: 'synthetic-audit', model: payload.model, status: 'completed',
      output: [], output_text: semanticReviewResponseText(payload, reading) ?? '', usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 } }));
    mockResolveGptRouting.mockResolvedValue({
      ok: true, plan: {
        matchedId: 'arcanos-gaming', module: 'ARCANOS:GAMING', route: 'gaming', action: 'query',
        availableActions: ['query'], moduleVersion: null, moduleDescription: null, matchMethod: 'exact',
      },
      _route: { gptId: 'arcanos-gaming', module: 'ARCANOS:GAMING', route: 'gaming', action: 'query' },
    });
    mockRouteGptRequest.mockImplementation(async ({ body }: { body: { payload: unknown } }) => ({
      ok: true, result: await ArcanosGaming.actions.query(body.payload),
      _route: { gptId: 'arcanos-gaming', module: 'ARCANOS:GAMING', route: 'gaming', action: 'query', availableActions: ['query'] },
    }));
    mockAxiosGet.mockImplementation(async (url: string, options: { headers: { Host: string } }) => {
      const path = new URL(url).pathname;
      if (options.headers.Host === 'archive.org' && path === '/metadata/KH1.5_guide') {
        return { data: JSON.stringify(gamingArchiveMetadata()), headers: { 'content-type': 'application/json' } };
      }
      if (options.headers.Host === gamingArchiveStorageHost && path === gamingArchiveDerivativePath) {
        return { data: gamingArchiveGuideText, headers: { 'content-type': 'text/plain' } };
      }
      throw new Error('Unexpected test HTTP target');
    });
  });

  afterEach(() => {
    clearGamingRagCache();
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    jest.restoreAllMocks();
  });

  it('passes actual fetched guide paragraphs through real extraction, ranking, module, and provider context', async () => {
    const response = await query();
    expect(response.status).toBe(200);
    expect(validateResponse(response.body)).toBe(true);
    expect(response.body.result).toMatchObject({ ok: true, data: { grounding: {
      groundingStatus: 'grounded', requestedSourceCount: 1, fetchedSourceCount: 1,
      fetchedSuppliedSourceCount: 1, groundedInSuppliedEvidence: true, suppliedEvidenceSourceCount: 1,
    } } });
    expect(response.body.result.data.grounding.usableSourceCount).toBeGreaterThanOrEqual(1);
    expect(response.body.result.data.grounding.citableSourceCount).toBeGreaterThanOrEqual(1);
    expect(response.body.result.data.grounding.selectedChunkCount).toBeGreaterThanOrEqual(1);
    expect(mockProvider).toHaveBeenCalledTimes(1);
    // The evidence is read once, and the draft is delivered as written, with its citation, after both reviews of it.
    expect(auditFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
    expect(response.body.result.data.response).toBe(guideDraft);
    expect(response.body.result.data.fallbackReason).toBeUndefined();
    const providerPrompt = (mockProvider.mock.calls[0][0] as { input: { prompt: string } }).input.prompt;
    expect(providerPrompt).toContain('Follow the western path to the courtyard');
    expect(providerPrompt).not.toContain('Download Options');
    expect(response.body.result.data.sources[0].url).toBe(gamingArchiveGuideUrl);
    expect(JSON.stringify(response.body)).not.toContain(gamingArchiveStorageHost);
    expect(mockAxiosGet).toHaveBeenCalledTimes(2);
    for (const [url, options] of mockAxiosGet.mock.calls) {
      expect(new URL(url as string).hostname).toBe('93.184.216.34');
      expect(options).toMatchObject({ maxRedirects: 0, proxy: false, signal: expect.any(Object) });
    }
  });

  describe('acquired base-game records through the public guide request', () => {
    const guideUrl = 'https://guides.example.org/samurai-uchigatana';
    const baseDescription = 'Use the Unsheathe heavy attack when enemy recovery permits a safe stance-breaking strike.';
    const answer = `**Unsheathe:** ${baseDescription} [1]\n\n*Source scope:* Base game. [1]`;
    const excluded = /DLC_ONLY_SENTINEL|UNSCOPED_SENTINEL|Shadow of the Erdtree/u;

    function baseGameQuery() {
      return request(app()).post('/gpt/arcanos-gaming').send({
        action: 'query', payload: { mode: 'guide', game: 'Elden Ring', edition: 'Base game',
          prompt: 'Use the supplied guide to explain Samurai Uchigatana Unsheathe combat rotation.', guideUrl },
      });
    }

    function acquirePage(scopeLabel: string, includeBase = true) {
      const row = (scope: string, description: string) =>
        `<tr><td>Samurai</td><td>Uchigatana</td><td>Unsheathe</td><td>${scope}</td><td>${description}</td></tr>`;
      mockAxiosGet.mockResolvedValue({ headers: { 'content-type': 'text/html' },
        data: `<html><title>Elden Ring Samurai Uchigatana guide</title><body><article>
          <p>In Elden Ring, this Samurai Uchigatana guide explains the starting katana and Unsheathe skill with intact gameplay instructions.</p>
          <table><thead><tr><th>Build</th><th>Item</th><th>Skill</th><th>${scopeLabel}</th><th>Description</th></tr></thead><tbody>
          ${includeBase ? row('base-game', baseDescription) : ''}
          ${row('Shadow of the Erdtree', 'DLC_ONLY_SENTINEL: use expansion katana after reaching the expansion area.')}
          </tbody></table>
          <p>UNSCOPED_SENTINEL: this Elden Ring Samurai Uchigatana guide explains Unsheathe with unsupported equipment substitution and combat rotation. Equip the weapon and extra armor to achieve reliable combat damage and safe rolls.</p>
          </article></body></html>` });
    }

    it.each(['Scope', 'Applicability', 'Edition'])('preserves the grounded guide while excluding incompatible %s records before presentation generation', async scopeLabel => {
      acquirePage(scopeLabel);
      const providerAnswer = `\n ${answer} \n`;
      mockProvider.mockResolvedValue({ result: providerAnswer });
      // Both statements rest on the one record of the base game.
      reading = { statements: [{ says: baseDescription, evidence: [baseDescription] }, { says: 'Base game', evidence: [`${scopeLabel}: base-game`] }],
        request: [{ text: 'Use the supplied guide to explain Samurai Uchigatana Unsheathe combat rotation.', status: 'ANSWERED' }] };
      const response = await baseGameQuery();
      expect(response.status).toBe(200);
      expect(validateResponse(response.body)).toBe(true);
      // The reviewed Markdown is delivered exactly as drafted.
      expect(response.body.result).toMatchObject({ ok: true, data: { response: providerAnswer, grounding: {
        groundingStatus: 'grounded', fetchedSuppliedSourceCount: 1, suppliedEvidenceSourceCount: 1,
        groundedInSuppliedEvidence: true, selectedChunkCount: 1, citableSourceCount: 1,
      } } });
      expect(response.body.result.data.fallbackReason).toBeUndefined();
      expect(response.body.result.data.sources).toEqual([{ url: guideUrl, snippet: expect.stringContaining(baseDescription) }]);
      expect(JSON.stringify(response.body)).not.toMatch(excluded);
      expect(mockProvider).toHaveBeenCalledTimes(1);
      const providerPrompt = (mockProvider.mock.calls[0][0] as TrinityWritingPipelineRequest).input.prompt;
      expect(providerPrompt).toContain(baseDescription);
      expect(providerPrompt).not.toMatch(excluded);
      expect(auditFormats()).toEqual(SEMANTIC_AUDIT_FORMATS);
      // What the writer is not shown is no evidence for the reader or the reviewers either.
      expect(JSON.stringify(auditedPassages())).toContain(baseDescription);
      expect(JSON.stringify(auditedPassages())).not.toMatch(excluded);
      expect(mockAxiosGet).toHaveBeenCalledTimes(1);
    });

    it.each(['Scope', 'Applicability', 'Edition'])('stops before generation when acquired %s records are DLC-only', async scopeLabel => {
      acquirePage(scopeLabel, false);
      const response = await baseGameQuery();
      expect(response.status).toBe(200);
      expect(validateResponse(response.body)).toBe(true);
      expect(response.body.result).toMatchObject({ ok: false, error: { code: 'GAMING_SOURCE_UNREADABLE', details: { grounding: {
        groundingStatus: 'insufficient_evidence', fetchedSuppliedSourceCount: 1,
        selectedChunkCount: 0, citableSourceCount: 0, groundedInSuppliedEvidence: false,
      } } } });
      expect(mockProvider).not.toHaveBeenCalled();
      expect(mockAuditResponsesCreate).not.toHaveBeenCalled();
      expect(mockStoredContext).not.toHaveBeenCalled();
    });
  });

  it.each([
    gamingArchiveLandingHtml,
    gamingArchiveLandingHtml.replace('Kingdom Hearts HD 1.5 Remix.', 'Kingdom Hearts HD 1.5 Remix beginner build and weapon manual for the complete walkthrough.'),
    gamingArchiveLandingHtml.replace('Kingdom Hearts HD 1.5 Remix.', 'How to use weapons in the Kingdom Hearts HD 1.5 Remix complete walkthrough.'),
  ])('rejects metadata-only HTML before provider invocation (including long catalog titles)', async (html) => {
    mockAxiosGet.mockResolvedValue({ data: html, headers: { 'content-type': 'text/html' } });
    const successLog = jest.spyOn(logger, 'info');
    const response = await query('https://guides.example.org/kh-guide');
    expect(response.status).toBe(200);
    expect(validateResponse(response.body)).toBe(true);
    expect(response.body.result).toMatchObject({ ok: false, error: {
      code: 'GAMING_SOURCE_UNREADABLE', details: { grounding: {
        groundingStatus: 'insufficient_evidence', fetchedSuppliedSourceCount: 1,
        usableSourceCount: 0, citableSourceCount: 0, selectedChunkCount: 0, groundedInSuppliedEvidence: false,
      } },
    } });
    expect(mockProvider).not.toHaveBeenCalled();
    expect(mockAuditResponsesCreate).not.toHaveBeenCalled();
    expect(mockStoredContext).not.toHaveBeenCalled();
    expect(successLog).not.toHaveBeenCalledWith('gaming.backend.success', expect.anything());
    expect(successLog).not.toHaveBeenCalledWith('gaming.grounding.success', expect.anything());
  });

  it.each(['malformed', '404', 'timeout', 'no_derivative', 'ambiguous_manuals'])('returns a controlled source failure for Archive %s', async (failure) => {
    if (failure === '404' || failure === 'timeout') {
      mockAxiosGet.mockRejectedValue(Object.assign(new Error('Synthetic HTTP failure'), { code: failure === 'timeout' ? 'ETIMEDOUT' : 'ERR_BAD_REQUEST' }));
    } else {
      const metadata = gamingArchiveMetadata();
      if (failure === 'no_derivative') metadata.files = [];
      if (failure === 'ambiguous_manuals') {
        metadata.files.push({ name: 'Other Manual.txt', source: 'original', format: 'Text', size: '1000' });
      }
      mockAxiosGet.mockResolvedValue({ data: failure === 'malformed' ? '{broken' : JSON.stringify(metadata), headers: { 'content-type': 'application/json' } });
    }
    const response = await query();
    expect(response.status).toBe(200);
    expect(validateResponse(response.body)).toBe(true);
    expect(response.body.result).toMatchObject({ ok: false, error: {
      code: 'GAMING_SOURCE_UNAVAILABLE', details: { grounding: {
        groundingStatus: 'unavailable', usableSourceCount: 0, citableSourceCount: 0,
        selectedChunkCount: 0, groundedInSuppliedEvidence: false,
      } },
    } });
    expect(mockProvider).not.toHaveBeenCalled();
    expect(mockAuditResponsesCreate).not.toHaveBeenCalled();
    expect(mockAxiosGet).toHaveBeenCalledTimes(1);
  });

  it('resolves www and reader-position URLs as one case-sensitive item across cache hits', async () => {
    const first = await request(app()).post('/gpt/arcanos-gaming').send({
      action: 'query', payload: {
        mode: 'guide', game: 'Kingdom Hearts HD 1.5 Remix',
        prompt: 'Use the supplied guide to explain the lantern checkpoint route and boss preparation.',
        guideUrls: [gamingArchiveGuideUrl, 'https://www.archive.org/details/KH1.5_guide/page/n4/mode/2up'],
      },
    });
    expect(first.body.result).toMatchObject({ ok: true, data: { grounding: {
      fetchedSourceCount: 1, suppliedEvidenceSourceCount: 1, groundedInSuppliedEvidence: true,
    } } });
    const second = await query('https://www.archive.org/details/KH1.5_guide/page/n4/mode/2up');
    expect(second.body.result.error).toBeUndefined();
    expect(second.body.result).toMatchObject({ ok: true, data: { grounding: { groundedInSuppliedEvidence: true } } });
    // Both requests deliver the draft from the same acquired passage of the one resolved item.
    expect(first.body.result.data.response).toBe(guideDraft);
    expect(second.body.result.data.response).toBe(first.body.result.data.response);
    expect(mockAxiosGet).toHaveBeenCalledTimes(2);
    expect(mockProvider).toHaveBeenCalledTimes(2);
    // The document is cached. A reading or a verdict never is.
    expect(auditFormats()).toEqual([...SEMANTIC_AUDIT_FORMATS, ...SEMANTIC_AUDIT_FORMATS]);
  });
});
