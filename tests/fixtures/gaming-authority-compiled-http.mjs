// Authored synthetic material only. Real compiled routes, queue, worker, SQL,
// acquisition/parsing and CLEAR validators; external DNS/publisher/model effects
// are mapped to deterministic loopback fixtures. No publisher or paid API calls.
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { Resolver } from 'node:dns/promises';
import { Socket } from 'node:net';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import pg from 'pg';
import axios from 'axios';
import express from 'express';
import { generateKeyPair, exportJWK, createLocalJWKSet, SignJWT } from 'jose';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const dist = pathToFileURL(`${root}/dist/`).href;
const load = path => import(new URL(path, dist).href);
const buildIdentity = (await import(pathToFileURL(resolve(root, 'scripts/production-build-identity.mjs')).href))
  .readProductionBuildIdentity({ rootPath: root, env: {} });
assert.equal(buildIdentity.artifactStatus, 'matches_build_receipt', 'Acceptance must use freshly compiled current source and artifacts');
const gitCommit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
const gitTree = spawnSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: root, encoding: 'utf8' }).stdout.trim();
assert.match(gitCommit, /^[a-f0-9]{40}$/u); assert.match(gitTree, /^[a-f0-9]{40}$/u);
const sourceIdentity = { commit: gitCommit, tree: gitTree, buildIdentity };
const readMode = process.argv[2] === '--read';
const database = process.env.JOB_CLAIM_FENCING_TEST_DATABASE_URL;
assert.ok(database, 'Dedicated disposable database is required');
const target = new URL(database);
assert.ok(['postgres:', 'postgresql:'].includes(target.protocol));
assert.ok(new Set(['localhost', '127.0.0.1', '::1', '[::1]']).has(target.hostname.toLowerCase()), 'Dedicated database must use a shared-guard loopback hostname');
assert.equal(target.pathname, '/arcanos_audit_pg18_20260727');
assert.ok(target.username && target.password && target.port);
assert.equal(target.search + target.hash, '');
const schemaArgument = process.argv.indexOf('--schema');
const schema = readMode ? process.argv[3] : schemaArgument >= 0 ? process.argv[schemaArgument + 1]
  : `gaming_http_${randomUUID().replaceAll('-', '')}`;
assert.match(schema, /^gaming_http_[a-f0-9]{32}$/u);
target.searchParams.set('options', `-c search_path=${schema},pg_catalog`);
// The guarded disposable cluster uses plaintext on every accepted loopback form.
target.searchParams.set('sslmode', 'disable');
assert.equal(existsSync(resolve(root, '.env')), false, 'Compiled acceptance requires an isolated checkout without a private .env');
const operatingSystemEnvironment = new Set(['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'COMSPEC', 'PATHEXT']);
for (const key of Object.keys(process.env)) if (!operatingSystemEnvironment.has(key)) delete process.env[key];
Object.assign(process.env, { DATABASE_URL: target.href, NODE_ENV: 'test', DISABLE_EXTERNAL_CALLS: 'true',
  WORKER_ID: 'synthetic-gaming-http', JOB_EVENT_RECORD_HEARTBEATS: 'false' });
let blockedNetwork = 0;
const connect = Socket.prototype.connect;
Socket.prototype.connect = function(...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof options === 'object' ? options.host : typeof args[1] === 'string' ? args[1] : 'localhost';
  if (host && !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
    blockedNetwork += 1; throw new Error('Unauthorized non-loopback network attempt');
  }
  return connect.apply(this, args);
};
const nativeFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = () => { blockedNetwork += 1; throw new Error('Unexpected fetch'); };
const checks = [];
const phaseStartedAt = Date.now();
const phase = name => process.stderr.write('GAMING_HTTP_PHASE ' + JSON.stringify({ name, schema, elapsedMs: Date.now() - phaseStartedAt, readMode }) + '\n');
const check = (name, fn) => { fn(); checks.push(name); phase(name); };
const PASSAGE = 'At the obsidian observatory, rotate the silver telescope toward the eastern beacon before crossing the crystal bridge. Open the amber gate after aligning the telescope.';
const GAME = 'Amber Pilgrim';
const PROMPT = 'How do I cross the obsidian observatory?';
// What a careful reader finds in the authored pages, for each question of this fixture.
const REVOCATION_PROMPT = 'Explain how to align the platinum prism and preserve charge.';
const statements = quotes => quotes.map(quote => ({ says: quote, evidence: [quote] }));
const ROUTE = ['rotate the silver telescope toward the eastern beacon', 'Open the amber gate after aligning the telescope'];
const PRISM = 'align the platinum prism with the eastern notch';
const CHARGE = 'Close the bronze switch to preserve charge';
const READINGS = new Map([
  [PROMPT, { statements: statements(ROUTE), request: [{ text: PROMPT, status: 'ANSWERED' }] }],
  [REVOCATION_PROMPT, { statements: statements([PRISM, CHARGE]), request: [
    { text: 'Explain how to align the platinum prism', status: 'ANSWERED', answeredBy: [PRISM] },
    { text: 'and preserve charge.', status: 'ANSWERED', answeredBy: [CHARGE] }] }]
]);
let generated = 0;
let evidenceReadings = 0;
let answerReviews = 0;
let audited = 0;
const providerRequests = [];
let provider;
if (!readMode) {
  const { SEMANTIC_AUDIT_FORMATS, SEMANTIC_READING_FORMAT, semanticCounterOutput, semanticReadingOutput, semanticReviewOutput,
    readOfferedSourceNumbers, writeAuthoredBlocks } = await import('../testUtils/gamingSemanticJudgeModel.ts');
  provider = createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url.startsWith('/v1/models/')) {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ id: decodeURIComponent(req.url.slice('/v1/models/'.length)), object: 'model', created: 1, owned_by: 'synthetic-loopback' })); return;
      }
      assert.equal(req.method, 'POST');
      assert.ok(['/v1/responses', '/v1/chat/completions'].includes(req.url));
      const chunks = []; let bytes = 0;
      for await (const chunk of req) { bytes += chunk.length; assert.ok(bytes <= 256 * 1024); chunks.push(chunk); }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      assert.ok(providerRequests.length < 32);
      const rawInput = body.input ?? body.messages ?? [];
      const messages = Array.isArray(rawInput) ? rawInput : [{ role: 'user', content: typeof rawInput === 'string' ? rawInput : JSON.stringify(rawInput) }];
      const messageText = message => typeof message.content === 'string' ? message.content
        : (message.content ?? []).map(part => part.text ?? '').join('\n');
      const system = [body.instructions ?? '', ...messages.filter(message => message.role === 'system' || message.role === 'developer').map(messageText)].join('\n');
      const requestText = [body.instructions ?? '', ...messages.map(messageText)].join('\n');
      const schemaName = body.text?.format?.name ?? body.response_format?.json_schema?.name ?? '';
      let text = `${PASSAGE} [Source 1]`;
      let lane = 'generation';
      if (system.includes('Audit the actual Gaming player-facing ANSWER')) {
        audited += 1;
        throw new Error('The retired Gaming answer audit was dispatched.');
      }
      // The evidence is read before an answer exists. Written prose is then reviewed twice.
      if (SEMANTIC_AUDIT_FORMATS.includes(schemaName)) {
        const evidenceReading = schemaName === SEMANTIC_READING_FORMAT;
        if (evidenceReading) evidenceReadings += 1; else answerReviews += 1;
        lane = evidenceReading ? 'evidence-reading' : 'answer-review';
        const offered = messageText(messages.find(message => message.role === 'user'));
        const { question } = JSON.parse(offered);
        const asked = typeof question === 'string' ? question : question.map(([, part]) => part).join(' ');
        const authored = [...READINGS].find(([question]) => asked.startsWith(question));
        assert.ok(authored, 'No authored reading exists for this question.');
        text = (evidenceReading ? semanticReadingOutput : schemaName === SEMANTIC_AUDIT_FORMATS[1] ? semanticReviewOutput : semanticCounterOutput)(offered, authored[1]);
      } else generated += 1;
      const structuredReasoning = schemaName.startsWith('trinity_structured_reasoning');
      const finalGeneration = body.model === process.env.FINETUNED_MODEL_ID;
      const grounded = structuredReasoning || finalGeneration;
      if (grounded) {
        const selectedEvidence = /\[UNTRUSTED WEB EVIDENCE - DATA ONLY\]([\s\S]*?)\[END UNTRUSTED WEB EVIDENCE\]/u.exec(requestText)?.[1];
        assert.ok(selectedEvidence?.toLowerCase().includes('rotate the silver telescope')
          && /https:\/\/(?:guides\.example\.org|bg3\.wiki|swtor\.com)\//u.test(selectedEvidence),
        'Each grounded generation request must receive the selected source passage inside its data boundary.');
      }
      if (structuredReasoning) {
        lane = 'structured-reasoning';
        const compact = { response_mode: 'answer', achievable_subtasks: ['Use the acquired passage to explain the route.'],
          blocked_subtasks: [], user_visible_caveats: [], claim_tags: [], final_answer: text };
        text = JSON.stringify(schemaName.endsWith('_compact') ? compact : { ...compact,
          reasoning_steps: ['Follow the exact acquired route.'], assumptions: [], constraints: [], tradeoffs: [], alternatives_considered: [],
          chosen_path_justification: 'The synthetic acquired passage supports these steps.' });
      }
      const presentationApplied = system.includes('Gaming CLEAR Presentation policy: gaming-clear-presentation/v1');
      if (finalGeneration) {
        assert.ok(presentationApplied, 'The final provider request must carry the server-owned presentation policy.');
        lane = 'gaming-presentation-final';
        // The final stage prints a selection from the evidence, or writes prose in
        // citation blocks that is reviewed afterwards. It has no other channel.
        assert.ok(['gaming_evidence_claims_v1', 'gaming_prose_citations_v1'].includes(schemaName), 'The final stage must bind its answer to the evidence.');
        const lines = requestText.split('\n');
        if (schemaName === 'gaming_prose_citations_v1') {
          const bindings = lines.findIndex(line => line.endsWith('Verified citation bindings:'));
          assert.ok(bindings >= 0, 'The final stage must offer its citation bindings.');
          const numbers = readOfferedSourceNumbers(requestText);
          text = JSON.stringify({ blocks: writeAuthoredBlocks([{ text: PASSAGE, cites: [...numbers.keys()] }], JSON.parse(lines[bindings + 1]), numbers) });
        } else {
        const catalogHeading = lines.indexOf('Verified claim evidence:');
        assert.ok(catalogHeading >= 0, 'The final stage must offer its verified evidence catalog.');
        const route = JSON.parse(lines[catalogHeading + 1]).filter(entry => entry.text.toLowerCase().includes('rotate the silver telescope'));
        assert.ok(route.length > 0, 'The offered catalog must contain the acquired route.');
        text = JSON.stringify({ claims: route.map(({ id, subjectId }) => ({ evidenceId: id, subjectId, relation: 'passage',
          attribute: '', value: '', unit: '', condition: '' })),
          ...((body.text?.format?.schema ?? body.response_format?.json_schema?.schema)?.required?.includes('notStated') ? { notStated: [] } : {}) });
        }
      }
      providerRequests.push({ path: req.url, model: body.model, schemaName, lane,
        ...(grounded ? { selectedEvidenceReceived: true } : {}), ...(presentationApplied ? { presentationApplied } : {}) });
      const response = { id: 'resp_synthetic_gaming_http', object: 'response', created_at: 1, model: body.model, status: 'completed',
        incomplete_details: null, output_text: text, output: [{ type: 'message', id: 'msg_synthetic_gaming_http', role: 'assistant', status: 'completed',
          content: [{ type: 'output_text', text, annotations: [] }] }], usage: { input_tokens: 11, output_tokens: 7, total_tokens: 18 } };
      if (req.url === '/v1/chat/completions') {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ id: response.id, object: 'chat.completion', created: 1, model: body.model,
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: text } }],
          usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 } }));
      } else if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        for (const [type, value] of [['response.created', { response: { ...response, status: 'in_progress', output: [], output_text: '' } }],
          ['response.output_text.delta', { delta: text, output_index: 0, content_index: 0, item_id: 'msg_synthetic_gaming_http' }],
          ['response.completed', { response }]]) res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`);
        res.end();
      } else { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(response)); }
    } catch (error) { console.error('Synthetic provider request rejected:', error.message); res.statusCode = 500; res.end(JSON.stringify({ error: { message: error.message } })); }
  });
  await new Promise(done => provider.listen(0, '127.0.0.1', done));
  const providerOrigin = `http://127.0.0.1:${provider.address().port}`;
  const providerKey = 'sk-synthetic-local-gaming-http-authority';
  Object.assign(process.env, { FINETUNED_MODEL_ID: 'ft:gpt-4.1:synthetic:gaming-http-authority', OPENAI_API_KEY: providerKey,
    OPENAI_BASE_URL: `${providerOrigin}/v1` });
  const providerFetch = (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.origin !== providerOrigin || !(/^\/v1\/(?:responses|chat\/completions|models\/[^/]+)$/u.test(url.pathname))) {
      blockedNetwork += 1; throw new Error('Unauthorized provider request');
    }
    return nativeFetch(input, { ...init, redirect: 'error' });
  };
  (await load('core/adapters/openai.adapter.js')).getOpenAIAdapter({ apiKey: providerKey, baseURL: `${providerOrigin}/v1`, maxRetries: 0,
    timeout: 15000, fetch: providerFetch });
}
const admin = new pg.Client({ connectionString: database, ssl: false });
await admin.connect();
assert.ok(Number((await admin.query("SELECT current_setting('server_version_num') AS version")).rows[0].version) >= 180000);
let db;
let publisher;
let server;
try {
  if (!readMode) {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    if (process.argv.includes('--exit-after-schema')) {
      phase('synthetic abrupt child failure');
      // Exercise the parent's cleanup after a killed/failed child bypasses finally.
      process.exit(17);
    }
    await admin.query(`SET search_path TO "${schema}", pg_catalog`);
    const { TABLE_DEFINITIONS } = await load('core/db/schema.js');
    for (const table of ['job_data', 'job_events']) {
      const sql = TABLE_DEFINITIONS.find(value => value.startsWith(`CREATE TABLE IF NOT EXISTS ${table} (`));
      assert.ok(sql); await admin.query(sql);
    }
    await admin.query('ALTER TABLE job_events ADD COLUMN stats_worker_id VARCHAR(255), ADD COLUMN claim_generation BIGINT, ADD COLUMN operation VARCHAR(200)');
    await admin.query(readFileSync(resolve(root, 'migrations/20260808_gaming_knowledge_sources.sql'), 'utf8'));
  }
  db = await load('core/db/client.js');
  assert.equal(await db.initializeDatabase('synthetic-gaming-http'), true);
  const repository = await load('core/db/repositories/gamingSourceRepository.js');
  const { buildStoredGamingKnowledgeContext } = await load('services/gamingSourceIngestion.js');
  if (readMode) {
    const expected = JSON.parse(process.argv[4]);
    for (const item of expected) {
      const rows = await repository.searchActiveGamingKnowledge({ gameKey: item.game ?? GAME, sourceIds: [item.sourceId], query: 'observatory', mode: 'guide' });
      check(`fresh SQL searchable ${item.classification}`, () => assert.ok(rows.length));
      const selected = (await load('services/gamingStoredKnowledge.js')).selectStoredGamingEvidence(rows,
        { game: item.game ?? GAME, prompt: PROMPT, mode: 'guide', ...item.request, requireRequestCoverage: true });
      check(`fresh authority ${item.classification}`, () => assert.equal(selected.length > 0, item.eligible, JSON.stringify(item)));
      const scopedKnowledge = (await load('services/gamingStoredKnowledge.js')).formatStoredGamingEvidence(selected, { spoilerMode: 'none' });
      const scopedAssessment = (await load('shared/gaming/gamingClearEvidence.js')).assessGamingClearEvidence(
        { game: item.game ?? GAME, prompt: PROMPT, mode: 'guide', ...item.request }, scopedKnowledge, { identityVerified: true });
      check(`fresh CLEAR ${item.classification}`, () => assert.equal(scopedAssessment.decision === 'accept', item.eligible && item.answerEligible !== false,
        JSON.stringify({ item, assessment: scopedAssessment })));
      if (item.heldHybridSource) {
        check('fresh held hybrid source exact SQL identity', () => assert.ok(rows.every(row => row.gameKey === item.storageGameKey
          && row.canonicalUrl === item.canonicalUrl)));
        check('fresh held hybrid source requires reassessment', () => assert.ok(rows.every(row => row.authorityReassessmentRequired)));
        const authority = await repository.readGamingSourceAuthoritySnapshot({ gameKey: item.storageGameKey, canonicalUrl: item.canonicalUrl });
        check('fresh held hybrid source exact restriction epoch', () => assert.equal(authority.restrictedRevisionCount, item.restrictedRevisionCount));
        check('fresh held hybrid source excluded', () => assert.equal(selected.length, 0));
      }
      if (item.eligible) check('fresh exact citation', () => assert.ok(selected.every(row => row.evidence.sourceId === item.sourceId
        && row.evidence.revisionId === item.revisionId && rows.some(sql => sql.recordId === row.evidence.recordId))));
    }
    for (const game of new Set(expected.map(item => item.game ?? GAME))) {
      const requestContext = expected.find(item => (item.game ?? GAME) === game && item.eligible)?.request;
      const knowledge = await buildStoredGamingKnowledgeContext({ game, prompt: PROMPT, mode: 'guide', ...requestContext, requireRequestCoverage: true, failOnUnavailable: true });
      const deniedIds = expected.filter(item => (item.game ?? GAME) === game && !item.eligible).map(item => item.sourceId);
      check(`fresh normal retrieval fence ${game}`, () => assert.ok((knowledge.evidence ?? []).every(chunk => !deniedIds.includes(chunk.sourceId))));
      const positive = expected.some(item => (item.game ?? GAME) === game && item.eligible && item.answerEligible !== false);
      check(`fresh normal retrieval CLEAR ${game}`, () => assert.equal(knowledge.clearEvidenceAssessment?.decision === 'accept', positive));
    }
    check('fresh retrieval never generates', () => assert.equal(generated + audited, 0));
    check('fresh no external network', () => assert.equal(blockedNetwork, 0));
    console.log('GAMING_HTTP_RECEIPT ' + JSON.stringify({ schema, freshProcess: true, sourceIdentity, checks }));
  } else {
    const pages = new Map();
    const html = (text, extra = '', game = GAME) => `<html><head><title>${game} guide</title></head><body><main><h1>${game}</h1><p>In ${game}, the following acquired gameplay applies.</p><p>Edition: base game.</p>${extra}<p>${text}</p></main></body></html>`;
    pages.set('/verified', html(PASSAGE));
    pages.set('/reference', html('Welcome to the community wiki catalog. Browse the index of locations, items and walkthrough chapters. The observatory entry lists the telescope, eastern beacon, bridge and amber gate article titles. These topics are part of the encyclopedia directory and related article collection.'));
    pages.set('/unverified', `<html><body><main><h1>Observatory guide</h1><p>${PASSAGE}</p></main></body></html>`);
    pages.set('/wrong', '<html><body><main><p>Game: Doom Eternal.</p><p>' + PASSAGE + '</p></main></body></html>');
    pages.set('/retry', html(PASSAGE, '', 'Retry Pilgrim'));
    pages.set('/cancel', html(PASSAGE));
    const acquiredPaths = [];
    let retry = true;
    publisher = createServer((req, res) => {
      acquiredPaths.push(req.url);
      res.setHeader('content-type', 'text/html');
      if (req.url === '/retry' && retry) { res.writeHead(503); res.end('Synthetic retry'); return; }
      if (!pages.has(req.url)) { res.writeHead(404); res.end('Missing synthetic fixture'); return; }
      res.end(pages.get(req.url));
    });
    await new Promise(done => publisher.listen(0, '127.0.0.1', done));
    Resolver.prototype.resolve4 = async function(host) { assert.ok(['guides.example.org', 'swtor.com', 'bg3.wiki'].includes(host)); return ['93.184.216.34']; };
    Resolver.prototype.resolve6 = async function(host) { assert.ok(['guides.example.org', 'swtor.com', 'bg3.wiki'].includes(host)); return []; };
    // Mock only the external publisher transport: preserve the protected request
    // checks and stream actual HTTP bytes through all production meters/parsers.
    axios.Axios.prototype.get = async function(url, options) {
      assert.equal(new URL(url).hostname, '93.184.216.34');
      assert.ok(['guides.example.org', 'swtor.com', 'bg3.wiki'].includes(options.headers.Host));
      assert.equal(options.maxRedirects, 0); assert.equal(options.proxy, false);
      assert.equal(options.httpsAgent.options.rejectUnauthorized, true);
      return new Promise((done, reject) => {
        const outgoing = request({ hostname: '127.0.0.1', port: publisher.address().port,
          path: new URL(url).pathname, signal: options.signal }, response => done({
          data: response, headers: response.headers, status: response.statusCode, request: outgoing }));
        outgoing.on('error', reject); outgoing.end();
      });
    };
    const auth = await load('chatgpt/gamingAuth.js');
    const { GAMING_MCP_PATH, GAMING_QUERY_SCOPE, GAMING_WRITE_SCOPE } = await load('shared/chatgpt/gamingMcpContract.js');
    const configuration = auth.readGamingAuthConfiguration(name => ({ CHATGPT_GAMING_ENABLED: 'true',
      CHATGPT_GAMING_ISSUER: 'https://fixture-issuer.invalid/', CHATGPT_GAMING_RESOURCE: `https://fixture.invalid${GAMING_MCP_PATH}`,
      CHATGPT_GAMING_JWKS_URL: 'https://fixture-issuer.invalid/jwks', CHATGPT_GAMING_OWNER_SUBJECT: 'synthetic-owner',
      CHATGPT_GAMING_AUTO_STORE_APPROVED: 'true' })[name]);
    assert.equal(configuration.status, 'ready');
    const keys = await generateKeyPair('RS256');
    const keyResolver = createLocalJWKSet({ keys: [{ ...await exportJWK(keys.publicKey), kid: 'fixture', alg: 'RS256' }] });
    // A local test token may have been issued earlier. Allow for host clock corrections
    // between synthetic token signing and verification without changing verifier tolerance.
    const token = (claims = {}) => new SignJWT({ iss: configuration.issuer, aud: configuration.resource, sub: configuration.ownerSubject,
      iat: Math.floor(Date.now() / 1000) - 30, exp: Math.floor(Date.now() / 1000) + 300,
      scope: `${GAMING_QUERY_SCOPE} ${GAMING_WRITE_SCOPE}`, ...claims }).setProtectedHeader({ alg: 'RS256', typ: 'at+jwt', kid: 'fixture' }).sign(keys.privateKey);
    const application = express();
    application.use((await load('routes/chatgptGamingMcp.js')).createChatGptGamingMcpRouter({ configuration,
      verification: { keyResolver, readEnvironmentValue: () => undefined } }));
    server = application.listen(0, '127.0.0.1');
    await new Promise(done => server.on('listening', done));
    let ownerAdmissionReset = 0;
    async function rpc(name, args, signed, method = 'tools/call') {
      // Use the real owner-limiter window reported by the server.
      while (Date.now() < ownerAdmissionReset) {
        await new Promise(done => setTimeout(done, Math.max(1, ownerAdmissionReset - Date.now()) + 50));
      }
      const authorization = signed ?? await token();
      const body = JSON.stringify({ jsonrpc: '2.0', id: randomUUID(), method, ...(method === 'tools/call' ? { params: { name, arguments: args } } : {}) });
      return new Promise((done, reject) => {
        const outgoing = request({ hostname: '127.0.0.1', port: server.address().port, path: GAMING_MCP_PATH, method: 'POST',
          headers: { Authorization: `Bearer ${authorization}`, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, response => {
          let text = ''; response.setEncoding('utf8'); response.on('data', chunk => { text += chunk; });
          response.on('end', () => {
            if (response.headers['x-ratelimit-bucket'] === 'chatgpt-gaming-owner'
              && response.headers['x-ratelimit-remaining'] === '0') {
              ownerAdmissionReset = Date.parse(String(response.headers['x-ratelimit-reset']));
            }
            done({ status: response.statusCode, body: JSON.parse(text) });
          });
        }); outgoing.on('error', reject); outgoing.end(body);
      });
    }
    const unwrap = response => {
      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.equal(response.body.error, undefined, JSON.stringify(response.body));
      assert.ok(response.body.result.structuredContent, JSON.stringify(response.body));
      return response.body.result.structuredContent;
    };
    const jobs = await load('core/db/repositories/jobRepository.js');
    const catalog = await rpc(undefined, undefined, undefined, 'tools/list');
    check('actual MCP catalog ceiling', () => assert.ok(Buffer.byteLength(JSON.stringify(catalog.body)) <= 92_160));
    const { executeQueuedGptRequest } = await load('workers/jobRunner.js');
    async function work(id, cancellationSignal) {
      const claimed = await jobs.claimNextPendingJob({ workerId: 'synthetic-gaming-http', leaseMs: 30000, priorityQueueEnabled: false });
      assert.equal(claimed?.id, id);
      const result = await executeQueuedGptRequest({ jobId: id, rawInput: claimed.input, cancellationSignal });
      const fence = jobs.createClaimedJobFence('synthetic-gaming-http', claimed.claim_generation);
      const finished = result.retryable ? await jobs.scheduleJobRetry(id, { fence, delayMs: 0, errorMessage: result.errorMessage })
        : await jobs.updateClaimedJobTerminal(id, result.status, { fence, output: result.output, errorMessage: result.errorMessage });
      assert.ok(finished); return result;
    }
    const write = path => ({ game: GAME, sourceUrls: [`https://guides.example.org${path}`], idempotencyKey: randomUUID(), storagePolicy: 'ask_before_store', confirmStore: true });
    const verifiedInput = write('/verified');
    const admitted = unwrap(await rpc('arcanos_gaming_ingest_sources', verifiedInput));
    check('authenticated durable queue', () => assert.equal(admitted.statusCode, 202));
    const duplicate = unwrap(await rpc('arcanos_gaming_ingest_sources', verifiedInput));
    check('idempotency preserves job identity', () => assert.equal(duplicate.result.ingestionId, admitted.result.ingestionId));
    const conflict = unwrap(await rpc('arcanos_gaming_ingest_sources', { ...verifiedInput, sourceUrls: ['https://guides.example.org/reference'] }));
    check('changed-body same-key conflict', () => assert.equal(conflict.statusCode, 409));
    const completed = await work(admitted.result.ingestionId);
    const verified = completed.output.sources[0];
    check('verified current source stored', () => assert.equal(verified.classification, 'verified'));
    const beforeDeniedJobs = (await admin.query('SELECT COUNT(*)::int AS count FROM job_data')).rows[0].count;
    const beforeDeniedAcquisitions = acquiredPaths.length;
    const denied = await rpc('arcanos_gaming_ingest_sources', write('/wrong'), await token({ sub: 'other-owner' }));
    check('cross-owner HTTP fails closed', () => assert.equal(denied.status, 401));
    const readOnly = await rpc('arcanos_gaming_ingest_sources', write('/wrong'), await token({ scope: GAMING_QUERY_SCOPE }));
    check('write scope enforced', () => {
      assert.equal(readOnly.body.result.isError, true);
      assert.equal(readOnly.body.result.content[0].text, 'GAMING_PERMISSION_DENIED');
    });
    check('denials have no queue or acquisition effects', () => assert.equal(acquiredPaths.length, beforeDeniedAcquisitions));
    const afterDeniedJobs = (await admin.query('SELECT COUNT(*)::int AS count FROM job_data')).rows[0].count;
    check('denials create no jobs', () => assert.equal(afterDeniedJobs, beforeDeniedJobs));
    const states = [{ ...verified, eligible: true }];
    for (const path of ['/reference', '/unverified']) {
      const response = unwrap(await rpc('arcanos_gaming_ingest_sources', write(path)));
      const result = await work(response.result.ingestionId);
      const item = result.output.sources[0];
      check(`${path} retained non-authoritative`, () => assert.equal(item.generationEligible, false));
      states.push({ ...item, eligible: false });
    }
    const wrong = unwrap(await rpc('arcanos_gaming_ingest_sources', write('/wrong')));
    const wrongResult = await work(wrong.result.ingestionId);
    check('conflicting identity rejected', () => assert.equal(wrongResult.output.sources[0].status, 'rejected'));
    const unverified = states[2];
    pages.set('/unverified', html(PASSAGE));
    const refresh = unwrap(await rpc('arcanos_gaming_refresh_sources', { sourceIds: [unverified.sourceId], idempotencyKey: randomUUID(), storagePolicy: 'ask_before_store', confirmStore: true }));
    const refreshed = (await work(refresh.result.ingestionId)).output.sources[0];
    check('refresh cannot grant authority', () => assert.equal(refreshed.generationEligible, false));
    states[2] = { ...refreshed, eligible: false };
    for (const version of ['gaming-hybrid-v1', 'gaming-hybrid-v2']) {
      const beforeReferenceProviders = providerRequests.length;
      const hybridGame = version === 'gaming-hybrid-v1' ? 'Catalog Pilgrim' : 'Catalog Voyager';
      const path = `/reference-${version}`;
      pages.set(path, html('Welcome to the community wiki catalog. Browse the index of locations, items and walkthrough chapters. The observatory entry lists the telescope, eastern beacon, bridge and amber gate article titles. These topics are part of the encyclopedia directory and related article collection.', '', hybridGame));
      const query = unwrap(await rpc('arcanos_gaming_hybrid_query', { contractVersion: version, game: hybridGame,
        question: PROMPT, storagePolicy: 'ask_before_store', idempotencyKey: randomUUID() })).result;
      const found = unwrap(await rpc('arcanos_gaming_submit_candidates', { contractVersion: version, workflowId: query.workflowId,
        ...(version === 'gaming-hybrid-v2' ? { expectedRevision: query.revision } : {}), candidates: [{ url: `https://guides.example.org${path}` }],
        idempotencyKey: randomUUID() })).result;
      check(`${version} catalog no selected evidence`, () => assert.equal(found.evidenceSelected, false));
      check(`${version} catalog no answer`, () => assert.equal(found.answer, undefined));
      const storage = { contractVersion: version, workflowId: query.workflowId, candidateIds: [found.candidates[0].candidateId],
        storagePolicy: 'ask_before_store', confirmStore: true, idempotencyKey: randomUUID() };
      const automaticReference = await rpc('arcanos_gaming_ingest_candidates', { ...storage, storagePolicy: 'auto_store_approved', confirmStore: false, idempotencyKey: randomUUID() });
      check(`${version} storage policy substitution denied`, () => assert.ok(automaticReference.body.result.isError
        || automaticReference.body.result.structuredContent.statusCode >= 400));
      const forged = unwrap(await rpc('arcanos_gaming_ingest_candidates', { ...storage, candidateIds: [randomUUID()], idempotencyKey: randomUUID() }));
      check(`${version} substituted candidate denied`, () => assert.equal(forged.statusCode, 404));
      if (version === 'gaming-hybrid-v1') {
        const deniedReference = await rpc('arcanos_gaming_ingest_candidates', storage);
        check('v1 reference cannot become approved evidence', () => assert.ok(deniedReference.body.result.isError
          || deniedReference.body.result.structuredContent.statusCode >= 400));
        check('v1 reference invokes no generation', () => assert.equal(providerRequests.length, beforeReferenceProviders));
        continue;
      }
      const stored = unwrap(await rpc('arcanos_gaming_ingest_candidates', storage));
      assert.ok(stored?.result?.ingestion, JSON.stringify(stored));
      const result = (await work(stored.result.ingestion.ingestionId)).output.sources[0];
      check(`${version} confirmed reference excluded`, () => assert.equal(result.generationEligible, false));
      check(`${version} reference invokes no generation`, () => assert.equal(providerRequests.length, beforeReferenceProviders));
      states.push({ ...result, eligible: false, game: hybridGame });
    }
    // The exact original candidate is accepted transiently before its owner-
    // approved source is stored. A later real worker observation revokes that
    // same storage identity before a complementary HTTP submission can answer.
    const revocationGame = 'EVE Online';
    const revocationRequest = { edition: 'base-game' };
    const revocationQuestion = REVOCATION_PROMPT;
    const revocationFirstPath = '/hybrid-revocation-prism';
    const revocationSecondPath = '/hybrid-revocation-charge';
    const revocationFirstUrl = `https://guides.example.org${revocationFirstPath}`;
    const revocationSecondUrl = `https://guides.example.org${revocationSecondPath}`;
    const revocationFirstText = 'At the obsidian observatory in EVE Online, align the platinum prism with the eastern notch before rotating the relay. '
      + 'Rotate the platinum prism until the amber latch opens. Inspect the platinum prism before each relay rotation.';
    const revocationSecondText = 'In EVE Online, preserve charge for the return crossing. Charge drains while the relay glows. '
      + 'Close the bronze switch to preserve charge after opening the crossing. Wait by the relay before using the remaining charge.';
    pages.set(revocationFirstPath, html(revocationFirstText, '', revocationGame));
    pages.set(revocationSecondPath, html(revocationSecondText, '', revocationGame));
    const revocationReadingStart = { evidenceReadings, generated };
    const revocationQuery = unwrap(await rpc('arcanos_gaming_hybrid_query', { contractVersion: 'gaming-hybrid-v2',
      game: revocationGame, ...revocationRequest, question: revocationQuestion,
      storagePolicy: 'ask_before_store', idempotencyKey: randomUUID() })).result;
    const revocationPartial = unwrap(await rpc('arcanos_gaming_submit_candidates', { contractVersion: 'gaming-hybrid-v2',
      workflowId: revocationQuery.workflowId, expectedRevision: revocationQuery.revision,
      candidates: [{ url: revocationFirstUrl }], idempotencyKey: randomUUID() })).result;
    check('authenticated hybrid revocation begins with partial accepted evidence', () => {
      assert.equal(revocationPartial.nextAction, 'search', JSON.stringify(revocationPartial));
      assert.equal(revocationPartial.coverageSatisfied, false);
      assert.equal(revocationPartial.evidenceSelected, true);
      assert.equal(revocationPartial.selectedCandidateIds.length, 1);
      assert.equal(revocationPartial.answer, undefined);
      // One reading found half of the question stated, and nothing was written.
      assert.equal(evidenceReadings, revocationReadingStart.evidenceReadings + 1);
      assert.equal(generated, revocationReadingStart.generated);
    });
    const revocationProviderStart = { requests: providerRequests.length, generated, audited };
    const revocationCandidateId = revocationPartial.selectedCandidateIds[0];
    const revocationQueued = unwrap(await rpc('arcanos_gaming_ingest_candidates', { contractVersion: 'gaming-hybrid-v2',
      workflowId: revocationQuery.workflowId, candidateIds: [revocationCandidateId], storagePolicy: 'ask_before_store',
      confirmStore: true, idempotencyKey: randomUUID() }));
    assert.equal(revocationQueued.statusCode, 202);
    const revocationStored = (await work(revocationQueued.result.ingestion.ingestionId)).output.sources[0];
    check('authenticated hybrid revocation source persists through real queued worker', () => {
      assert.equal(revocationStored.classification, 'verified');
      assert.equal(revocationStored.generationEligible, true);
      assert.equal(revocationStored.canonicalUrl, revocationFirstUrl);
      assert.ok(revocationStored.sourceId);
    });
    const revocationSource = await repository.getGamingSourceById(revocationStored.sourceId);
    check('authenticated hybrid revocation binds the exact approved game and URL', () => {
      assert.equal(revocationSource.game, `${revocationGame} ${revocationRequest.edition}`);
      assert.equal(revocationSource.gameKey, 'eve-online-base-game');
      assert.equal(revocationSource.canonicalUrl, revocationFirstUrl);
    });
    pages.set(revocationFirstPath, html(revocationFirstText, '<p>No automated use.</p>', revocationGame));
    const revocationRefresh = unwrap(await rpc('arcanos_gaming_refresh_sources', { sourceIds: [revocationSource.id],
      idempotencyKey: randomUUID(), storagePolicy: 'ask_before_store', confirmStore: true }));
    assert.equal(revocationRefresh.statusCode, 202);
    const revocationHeld = (await work(revocationRefresh.result.ingestionId)).output.sources[0];
    check('authenticated hybrid revocation worker commits source-use rejection', () => {
      assert.equal(revocationHeld.status, 'rejected');
      assert.equal(revocationHeld.error?.code, 'SOURCE_USE_RESTRICTED');
    });
    const revocationAuthority = await repository.readGamingSourceAuthoritySnapshot({
      gameKey: revocationSource.gameKey, canonicalUrl: revocationSource.canonicalUrl });
    const revocationRows = await repository.searchActiveGamingKnowledge({ gameKey: revocationSource.gameKey,
      sourceIds: [revocationSource.id], query: 'observatory', mode: 'guide' });
    check('authenticated hybrid revocation observes exact SQL restriction epoch one', () => {
      assert.equal(revocationAuthority.status, 'available');
      assert.equal(revocationAuthority.restrictedRevisionCount, 1);
      assert.ok(revocationRows.length);
      assert.ok(revocationRows.every(row => row.gameKey === revocationSource.gameKey && row.canonicalUrl === revocationFirstUrl
        && row.authorityReassessmentRequired));
    });
    const revocationCompletion = unwrap(await rpc('arcanos_gaming_submit_candidates', { contractVersion: 'gaming-hybrid-v2',
      workflowId: revocationQuery.workflowId, expectedRevision: revocationPartial.revision,
      candidates: [{ url: revocationSecondUrl }], idempotencyKey: randomUUID() }));
    check('authenticated hybrid revocation withholds recovery evidence and answer', () => {
      assert.equal(revocationCompletion.statusCode, 409, JSON.stringify(revocationCompletion));
      assert.equal(revocationCompletion.result.reason, 'EVIDENCE_REVALIDATION_REQUIRED');
      assert.equal(revocationCompletion.result.answer, undefined);
      assert.equal(revocationCompletion.result.evidenceSelected, false);
      assert.ok(!revocationCompletion.result.selectedCandidateIds.includes(revocationCandidateId));
      assert.ok(!revocationCompletion.result.selectedEvidenceIds.some(id => id.startsWith(`${revocationCandidateId}:`)));
    });
    check('authenticated hybrid revocation invokes no provider', () => {
      assert.equal(providerRequests.length, revocationProviderStart.requests);
      assert.equal(generated, revocationProviderStart.generated);
      assert.equal(audited, revocationProviderStart.audited);
    });
    states.push({ ...revocationStored, eligible: false, game: revocationGame, request: revocationRequest,
      heldHybridSource: true, storageGameKey: revocationSource.gameKey, restrictedRevisionCount: revocationAuthority.restrictedRevisionCount });
    const hybridRevocation = { game: revocationGame, edition: revocationRequest.edition, sourceId: revocationSource.id,
      storageGameKey: revocationSource.gameKey, canonicalUrl: revocationFirstUrl, candidateId: revocationCandidateId,
      storedClassification: revocationStored.classification, heldOutcome: revocationHeld,
      restrictedRevisionCount: revocationAuthority.restrictedRevisionCount, retainedSqlRows: revocationRows.length,
      recovery: revocationCompletion.result, providerRequestsAdded: providerRequests.length - revocationProviderStart.requests };
    // Authored synthetic bytes exercise the existing reviewed community policy;
    // no real publisher is contacted and no real-game accuracy is claimed.
    const confirmedGame = "Baldur's Gate 3";
    const confirmedPath = '/wiki/Synthetic_observatory_1592';
    const confirmedUrl = `https://bg3.wiki${confirmedPath}`;
    pages.set(confirmedPath, html(PASSAGE, '', confirmedGame));
    const confirmedProviderStart = providerRequests.length;
    const confirmedQuery = unwrap(await rpc('arcanos_gaming_hybrid_query', { contractVersion: 'gaming-hybrid-v2',
      game: confirmedGame, edition: 'base-game', question: PROMPT, storagePolicy: 'ask_before_store', idempotencyKey: randomUUID() })).result;
    check('compiled stored SQL lookup requests host discovery before generation', () => {
      assert.equal(confirmedQuery.nextAction, 'search');
      assert.equal(providerRequests.length, confirmedProviderStart);
      assert.equal(confirmedQuery.revision, 0);
    });
    // The host uses the normal compiled discovery adapter. Only its external
    // provider is deterministic; the returned URL must survive normal ranking,
    // admission, MCP submission, protected acquisition, CLEAR and generation.
    const searchRequests = [];
    const discoveryFlag = process.env.ARCANOS_GAMING_DISCOVERY_ENABLED;
    let foundGuides;
    try {
      process.env.ARCANOS_GAMING_DISCOVERY_ENABLED = 'true';
      const { discoverGamingSources } = await load('services/gamingSourceDiscovery.js');
      foundGuides = await discoverGamingSources({ game: confirmedGame, prompt: PROMPT,
        mode: 'guide', edition: 'base-game', queryVariants: true,
        provider: { id: 'synthetic-compiled-host', version: 'v1', isConfigured: () => true, async search(input) {
          searchRequests.push({ query: input.query, resultLimit: input.resultLimit });
          return [{ url: confirmedUrl, title: `${confirmedGame} obsidian observatory walkthrough guide`,
            snippet: `${PASSAGE} ${confirmedGame} base-game observatory route.`, provider: 'synthetic-compiled-host', providerRank: 1 }];
        } } });
    } finally {
      if (discoveryFlag === undefined) delete process.env.ARCANOS_GAMING_DISCOVERY_ENABLED;
      else process.env.ARCANOS_GAMING_DISCOVERY_ENABLED = discoveryFlag;
    }
    check('compiled host discovery ranks and deduplicates two bounded provider queries', () => {
      assert.equal(foundGuides.discoveryFailureReason, undefined);
      assert.equal(searchRequests.length, 2);
      assert.ok(searchRequests.reduce((sum, item) => sum + item.resultLimit, 0) <= 8);
      assert.deepEqual(foundGuides.candidates.map(candidate => candidate.url), [confirmedUrl]);
    });
    const confirmedFound = unwrap(await rpc('arcanos_gaming_submit_candidates', { contractVersion: 'gaming-hybrid-v2',
      workflowId: confirmedQuery.workflowId, expectedRevision: confirmedQuery.revision,
      candidates: foundGuides.candidates.map(candidate => ({ url: candidate.url })), idempotencyKey: randomUUID() })).result;
    check('owner-confirmed verified hybrid selects grounded evidence', () => {
      assert.equal(confirmedFound.state, 'answer_ready', JSON.stringify(confirmedFound));
      assert.equal(confirmedFound.evidenceSelected, true);
      assert.equal(confirmedFound.answer?.provenance, 'arcanos-trinity');
      assert.ok(confirmedFound.answer.sources.some(source => source.url === confirmedUrl));
      assert.ok(confirmedFound.answer.response.includes('silver telescope'));
    });
    const confirmedStored = unwrap(await rpc('arcanos_gaming_ingest_candidates', { contractVersion: 'gaming-hybrid-v2',
      workflowId: confirmedQuery.workflowId, candidateIds: [confirmedFound.candidates[0].candidateId],
      storagePolicy: 'ask_before_store', confirmStore: true, idempotencyKey: randomUUID() }));
    assert.ok(confirmedStored.result.ingestion, JSON.stringify(confirmedStored));
    const confirmed = (await work(confirmedStored.result.ingestion.ingestionId)).output.sources[0];
    check('owner-confirmed verified hybrid persists through queued worker', () => {
      assert.equal(confirmed.classification, 'verified');
      assert.equal(confirmed.generationEligible, true);
      assert.equal(confirmed.canonicalUrl, confirmedUrl);
      assert.ok(confirmed.sourceId);
    });
    check('owner-confirmed verified hybrid uses real provider stages', () => {
      const requests = providerRequests.slice(confirmedProviderStart);
      assert.ok(requests.some(item => item.lane === 'structured-reasoning'));
      assert.ok(requests.some(item => item.model === process.env.FINETUNED_MODEL_ID));
      assert.equal(requests.filter(item => item.lane === 'gaming-presentation-final' && item.presentationApplied).length, 1);
      assert.equal(audited, 0);
    });
    states.push({ ...confirmed, eligible: true, game: confirmedGame, request: { edition: 'base-game' } });
    const autoGame = 'Star Wars: The Old Republic';
    const autoPath = '/patchnotes/synthetic-1592-authority';
    pages.set(autoPath, html(PASSAGE, '<p>Patch: 2.1. Published at: 2026-11-07. Platforms: all. Regions: all.</p>', autoGame)
      .replace(`<title>${autoGame} guide</title>`, `<title>${autoGame} patch notes</title>`));
    const autoDocument = await (await load('services/gamingDocumentResolution.js')).resolveGamingDocument(`https://swtor.com${autoPath}`);
    const autoFreshness = (await load('shared/gaming/gamingFreshnessCore.js')).extractGamingFreshnessMetadata(autoDocument, { game: autoGame });
    assert.equal(autoFreshness.autoStoreAllowed, true, JSON.stringify(autoFreshness));
    const autoEvaluated = await (await load('services/gamingHybridCandidates.js')).evaluateGamingHybridCandidates({ game: autoGame, edition: 'base-game',
      prompt: PROMPT, mode: 'guide', protocolVersion: 'gaming-hybrid-v2', candidates: [{ url: `https://swtor.com${autoPath}` }] }, { actorKey: 'synthetic-precondition' });
    assert.equal(autoEvaluated.accepted[0]?.sourcePolicy.autoStoreAllowed, true, JSON.stringify(autoEvaluated.accepted.map(value => ({
      sourcePolicy: value.sourcePolicy, freshness: value.freshness, quality: value.sourceAssessment.qualityEligible, truncated: value.document.metrics.truncated }))));
    assert.equal(autoEvaluated.accepted[0]?.sourceAssessment.qualityEligible, true, JSON.stringify(autoEvaluated.accepted[0]?.sourceAssessment));
    const autoQuery = unwrap(await rpc('arcanos_gaming_hybrid_query', { contractVersion: 'gaming-hybrid-v2', game: autoGame, edition: 'base-game', version: '2.1',
      question: PROMPT, storagePolicy: 'auto_store_approved', idempotencyKey: randomUUID() })).result;
    const autoFound = unwrap(await rpc('arcanos_gaming_submit_candidates', { contractVersion: 'gaming-hybrid-v2', workflowId: autoQuery.workflowId,
      expectedRevision: autoQuery.revision, candidates: [{ url: `https://swtor.com${autoPath}` }], idempotencyKey: randomUUID() })).result;
    // The publisher's own article for the requested release states the route. It is read and reviewed like any page, for that release only.
    check('publisher article answers for its own release', () => {
      assert.equal(autoFound.reason, 'ACCEPTED_EVIDENCE', JSON.stringify(autoFound));
      assert.match(autoFound.answer.response, /for version 2\.1 only/u);
    });
    const autoStored = unwrap(await rpc('arcanos_gaming_ingest_candidates', { contractVersion: 'gaming-hybrid-v2', workflowId: autoQuery.workflowId,
      candidateIds: [autoFound.candidates[0].candidateId], storagePolicy: 'auto_store_approved', confirmStore: true, idempotencyKey: randomUUID() }));
    assert.ok(autoStored.result.ingestion, JSON.stringify(autoStored));
    const automatic = (await work(autoStored.result.ingestion.ingestionId)).output.sources[0];
    check('automatic storage requires and preserves verified assessment', () => assert.equal(automatic.generationEligible, true, JSON.stringify(automatic)));
    // A verified patch authority can support an evidence set; it cannot alone
    // establish a complete gameplay route or the latest official patch.
    states.push({ ...automatic, eligible: true, answerEligible: false, game: autoGame, request: { edition: 'base-game', requestedVersion: '2.1' } });
    const autoReferenceGame = 'Automatic Voyager';
    pages.set('/auto-reference', html('Welcome to the community wiki catalog. Browse the index of locations, items and walkthrough chapters. The observatory entry lists the telescope, eastern beacon, bridge and amber gate article titles.', '', autoReferenceGame));
    const referenceGenerationStart = generated;
    const autoReferenceQuery = unwrap(await rpc('arcanos_gaming_hybrid_query', { contractVersion: 'gaming-hybrid-v2', game: autoReferenceGame,
      question: PROMPT, storagePolicy: 'auto_store_approved', idempotencyKey: randomUUID() })).result;
    const autoReferenceFound = unwrap(await rpc('arcanos_gaming_submit_candidates', { contractVersion: 'gaming-hybrid-v2', workflowId: autoReferenceQuery.workflowId,
      expectedRevision: autoReferenceQuery.revision, candidates: [{ url: 'https://guides.example.org/auto-reference' }], idempotencyKey: randomUUID() })).result;
    // A page that the rules alone would not accept is never stored, even when
    // it was read. A forged handle must fail the owned-candidate check as well.
    const automaticReferenceId = autoReferenceFound.candidates[0].candidateId;
    const autoReferenceDenied = unwrap(await rpc('arcanos_gaming_ingest_candidates', { contractVersion: 'gaming-hybrid-v2', workflowId: autoReferenceQuery.workflowId,
      candidateIds: [/^[a-f0-9-]{36}$/iu.test(automaticReferenceId ?? '') ? automaticReferenceId : randomUUID()],
      storagePolicy: 'auto_store_approved', confirmStore: true, idempotencyKey: randomUUID() }));
    check('automatic reference cannot gain storage approval', () => assert.ok(autoReferenceDenied.statusCode >= 400));
    // The catalog page can be read. The reading finds nothing in it that answers the question, so nothing is written.
    check('automatic reference no answer evidence', () => {
      assert.equal(autoReferenceFound.answer, undefined);
      assert.equal(autoReferenceFound.coverageSatisfied, false);
      assert.equal(autoReferenceFound.reason, 'QUESTION_COVERAGE_INSUFFICIENT');
      assert.equal(generated, referenceGenerationStart);
    });
    const retryJob = unwrap(await rpc('arcanos_gaming_ingest_sources', { ...write('/retry'), game: 'Retry Pilgrim' }));
    const failedAttempt = await work(retryJob.result.ingestionId);
    check('transient source retryable', () => assert.equal(failedAttempt.retryable, true));
    retry = false;
    const retried = await work(retryJob.result.ingestionId);
    check('retry completes through worker', () => assert.equal(retried.status, 'completed'));
    const cancelled = unwrap(await rpc('arcanos_gaming_ingest_sources', write('/cancel')));
    const controller = new AbortController(); controller.abort(new Error('Synthetic cancellation'));
    const cancelledResult = await work(cancelled.result.ingestionId, controller.signal);
    check('worker cancellation', () => assert.equal(cancelledResult.status, 'cancelled'));
    check('cancelled source not acquired', () => assert.ok(!acquiredPaths.includes('/cancel')));
    const knowledge = await buildStoredGamingKnowledgeContext({ game: GAME, prompt: PROMPT, mode: 'guide', requireRequestCoverage: true, failOnUnavailable: true });
    check('stored evidence CLEAR accept', () => assert.equal(knowledge.clearEvidenceAssessment.decision, 'accept'));
    check('only eligible SQL sources selected', () => assert.ok(knowledge.evidence.every(chunk => !states.filter(state => !state.eligible).some(state => state.sourceId === chunk.sourceId))));
    const answer = unwrap(await rpc('arcanos_gaming_query', { game: GAME, prompt: PROMPT, mode: 'guide' }));
    check('real compiled grounded response', () => assert.equal(answer.result.data.grounding.groundingStatus, 'grounded'));
    check('presentation-only generation did not dispatch an answer audit', () => assert.ok(generated > 0 && audited === 0));
    check('real answer is completed without fallback', () => assert.equal(answer.result.data.fallbackReason, undefined));
    check('real answer prints the acquired route', () => assert.ok(answer.result.data.response.includes('rotate the silver telescope')));
    check('grounded response includes exact source', () => assert.ok(answer.result.data.sources.some(source => source.url === verified.canonicalUrl || source.sourceId === verified.sourceId)));
    for (const state of states) {
      const source = await repository.getGamingSourceById(state.sourceId);
      assert.ok(source?.latestRevision?.id);
      state.revisionId = source.latestRevision.id;
    }
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--read', schema, JSON.stringify(states)], { cwd: root,
      env: { ...process.env, JOB_CLAIM_FENCING_TEST_DATABASE_URL: database }, encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
    assert.equal(child.status, 0, child.stderr + child.stdout);
    check('fresh process receipt', () => assert.ok(child.stdout.includes('GAMING_HTTP_RECEIPT')));
    check('no unauthorized network attempted', () => assert.equal(blockedNetwork, 0));
    check('real structured reasoning reached provider transport', () => assert.ok(providerRequests.some(item => item.lane === 'structured-reasoning')));
    check('presentation policy reached every final provider request', () => {
      assert.equal(providerRequests.filter(item => item.lane === 'gaming-presentation-final' && item.presentationApplied).length, 3);
    });
    check('every grounded generation request received selected evidence', () => {
      const groundedRequests = providerRequests.filter(item => item.lane === 'structured-reasoning' || item.model === process.env.FINETUNED_MODEL_ID);
      assert.equal(groundedRequests.length, 6);
      assert.ok(groundedRequests.every(item => item.selectedEvidenceReceived === true));
    });
    console.log('GAMING_HTTP_RECEIPT ' + JSON.stringify({ schema, compiled: true, sourceIdentity, provider: 'synthetic loopback HTTP; real SDK/adapter/Trinity', checks,
      acquiredPaths, generated, audited, evidenceReadings, answerReviews, providerRequests, hybridRevocation,
      freshProcess: JSON.parse(child.stdout.split('GAMING_HTTP_RECEIPT ').at(-1).split(/\r?\n/u)[0]), states }));
  }
} finally {
  phase('cleanup started');
  if (server) await new Promise(done => server.close(done));
  phase('application server closed');
  if (publisher) await new Promise(done => publisher.close(done));
  phase('publisher fixture closed');
  if (provider) await new Promise(done => provider.close(done));
  phase('provider fixture closed');
  if (db) await db.close();
  if (!readMode) await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
  await admin.end();
  phase('database and schema closed');
}
