import {
  createDefaultTrinityReasoningHonesty,
  deriveTrinityCapabilityFlags,
  parseCoreCheckResult,
  parseCoreRuntimeFact,
} from './trinityHonesty.js';
import { createTrinityStructuredOutputValidator, TrinityStructuredOutputError } from './trinityStructuredOutput.js';

export const CORE_AUTHORITY_OUTPUT_POLICY = 'core-authority-output/v1';
const MAX_SOURCE_BYTES = 4_096;
const MAX_CANDIDATE_BYTES = 1_024;
const MAX_ROWS = 12;
const MAX_COST_PRECISION = 8;

export const CORE_AUTHORITY_OUTPUT_FORMAT = {
  type: 'json_schema',
  json_schema: {
    name: 'core_authority_output_v1',
    strict: true,
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['version', 'claims'],
      properties: {
        version: { type: 'string', enum: [CORE_AUTHORITY_OUTPUT_POLICY] },
        claims: { type: 'array', minItems: 1, maxItems: MAX_ROWS + 2,
          items: { type: 'string', pattern: '^fact_[1-9][0-9]?$' } },
      },
    },
  },
} as const;

export interface CoreAuthorityOutputPolicy {
  instructions: string;
  sourceCatalog: string;
  format: typeof CORE_AUTHORITY_OUTPUT_FORMAT;
  render(candidate: string): string;
}

interface Fact {
  evidence: string;
  render(): string;
}

interface FactPlan {
  groups: Fact[][];
  bullets?: boolean;
}

const COMPARISON = /^(?:please )?(?:compare|rank) (?<rows>.+?\))(?:\.\s+(?<instructions>.+)|\.?)$/iu;
const COMPARISON_INSTRUCTIONS = /^(?:state|list|report|show|include) (?:each|every|all) (?:of the )?(?:results?|scores?)(?: and|,)?\s+(?:then )?(?:identify|name|show|state|report) (?:the )?(?:highest[- ]scoring candidates?|(?:candidates? with )?(?:the )?(?:highest|best) scores?) and (?:the )?(?:lowest|cheapest) cost among (?:them|the leaders|those candidates?)[.!]?$/iu;
const COMPARISON_FORMAT = /^(?:use|return|give) (?:(?<currency>[A-Z]{3}) and )?(?:exactly )?(?:two|2) (?:bullet points|bullets)[.!]?$/iu;
const COMPARISON_ROW = /^(?<name>[\p{L}\p{N}][\p{L}\p{M}\p{N}'’ _-]{0,63}?)\s*\(\s*(?<passed>\d{1,8})\s*\/\s*(?<total>\d{1,8})\s*,\s*(?<currency>[A-Z]{3})\s+(?<cost>\d{1,9}(?:\.\d{1,8})?)\s*\)$/u;

interface ComparisonRow {
  name: string;
  passed: number;
  total: number;
  currency: string;
  cost: string;
}

function parseComparisonRow(text: string): ComparisonRow | undefined {
  const match = COMPARISON_ROW.exec(text.trim())?.groups;
  if (!match) return undefined;
  const { name, currency, cost } = match;
  const passed = Number(match.passed);
  const total = Number(match.total);
  return name && currency && cost && passed <= total && total > 0
    ? { name: name.trim(), passed, total, currency, cost } : undefined;
}

function scaledCost(cost: string): bigint {
  const [whole, fractional = ''] = cost.split('.');
  return BigInt(whole + fractional.padEnd(MAX_COST_PRECISION, '0'));
}

const list = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

function comparisonPlan(request: string): FactPlan | undefined {
  const match = COMPARISON.exec(request)?.groups;
  if (!match?.rows) return undefined;
  const rows = match.rows.split(/(?<=\))(?:,\s*(?:and\s+)?|\s+and\s+)/iu).map(parseComparisonRow);
  if (rows.length < 2 || rows.length > MAX_ROWS || !rows.every(row => row !== undefined)) return undefined;
  const { total, currency } = rows[0]!;
  if (new Set(rows.map(row => row.name.normalize('NFC').replace(/ +/gu, ' ').toLowerCase())).size !== rows.length
    || rows.some(row => row.total !== total || row.currency !== currency)) return undefined;

  const directives = match.instructions?.split(/(?<=[.!?])\s+/u) ?? [];
  if (directives.length > 2 || (directives.length > 0 && !COMPARISON_INSTRUCTIONS.test(directives[0]!))) return undefined;
  const format = directives[1] === undefined ? undefined : COMPARISON_FORMAT.exec(directives[1]);
  if (directives[1] !== undefined && (!format || (format.groups?.currency && format.groups.currency.toUpperCase() !== currency))) {
    return undefined;
  }

  const high = Math.max(...rows.map(row => row.passed));
  const leaders = rows.filter(row => row.passed === high);
  const leaderNames = list.format(leaders.map(row => row.name));
  const minimum = leaders.map(row => scaledCost(row.cost)).reduce((a, b) => a < b ? a : b);
  const cheapest = leaders.filter(row => scaledCost(row.cost) === minimum);
  const cheapestNames = list.format(cheapest.map(row => row.name));
  return {
    bullets: Boolean(format),
    groups: [rows.map(({ name, passed, total, currency, cost }) => ({
      evidence: `${name} (${passed}/${total}, ${currency} ${cost})`,
      render: () => `${name} passed ${passed}/${total} at ${currency} ${cost}.`,
    })), [
      { evidence: `Highest score: ${leaderNames}`,
        render: () => leaders.length === 1 ? `${leaderNames} had the highest score.` : `${leaderNames} tied for the highest score.` },
      { evidence: `Lowest cost among the highest scorers: ${cheapestNames}`,
        render: () => cheapest.length === 1 ? `${cheapestNames} had the lowest cost among them.` : `${cheapestNames} tied for the lowest cost among them.` },
    ]],
  };
}

const REPORT_START = /^(?:use|rely on) only (?:this|the following|the supplied) report:\s*/iu;
const REPORT_REQUEST = /^(?:explain|summarize|describe) (?:the )?(?:reported )?(?:result|outcome) and (?:state|give|report) (?:the )?(?<field>(?:[\p{L}][\p{L}-]* ){0,4}duration) only if (?:the )?report (?:establishes|provides|states|specifies|includes) it[.!]?$/iu;
const REPORT_GAP_REQUEST = /^if (?:the )?(?<field>(?:[\p{L}][\p{L}-]* ){0,4}(?:duration|information)|it) is (?:missing|absent|unavailable),\s*(?:say so|state that (?:it is missing|the report does not specify it))(?: without (?:guessing|estimating))?[.!]?$/iu;
const REPORT_SCORE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}'’ _-]{0,95} (?:passed|cleared|scored) [\p{L}\d]+(?:[- ][\p{L}]+)?\s*(?:\/|(?:out )?of )\s*[\p{L}\d]+(?:[- ][\p{L}]+)? (?:checks?|tests?|cases?)[.!]?$/iu;
const REPORT_DURATION = /^(?<field>(?:[\p{L}][\p{L}-]* ){0,4}duration):\s*(?<value>\d{1,9}(?:\.\d{1,6})? (?:milliseconds?|seconds?|minutes?|hours?|days?|weeks?))[.!]?$/iu;

function reportPlan(request: string): FactPlan | undefined {
  const header = REPORT_START.exec(request);
  if (!header) return undefined;
  const segments = request.slice(header[0].length).split(/(?<=[.!?])\s+|\r?\n+/u).map(part => part.trim());
  const index = segments.findIndex(part => REPORT_REQUEST.test(part));
  if (index < 1 || index > 2 || segments.length !== index + 2) return undefined;
  const field = REPORT_REQUEST.exec(segments[index]!)?.groups?.field?.toLowerCase();
  const gapField = REPORT_GAP_REQUEST.exec(segments[index + 1]!)?.groups?.field?.toLowerCase();
  if (!field || !gapField || ![field, 'duration', 'information', 'it'].includes(gapField)) return undefined;

  const score = segments[0]!;
  if (!REPORT_SCORE.test(score) || !parseCoreCheckResult(score)?.valid) return undefined;
  const measured = segments[1] && index === 2 ? REPORT_DURATION.exec(segments[1])?.groups : undefined;
  if (index === 2 && measured?.field?.toLowerCase() !== field) return undefined;
  const value = measured?.value;
  return { groups: [[{
    evidence: score,
    render: () => `The supplied report states that ${score.replace(/[.!]$/u, '')}.`,
  }], [{
    evidence: value === undefined ? `Report has no ${field}` : `${field}: ${value}`,
    render: () => value === undefined ? `The report does not specify the ${field}.` : `The supplied report gives a ${field} of ${value}.`,
  }]] };
}

const OPERATIONS_REQUEST = /^(?:summari[sz]e|list|report) (?:the )?(?:(?<count>\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) )?(?:historical|past|reported|recorded) (?:observations?|measurements?|results?|facts?) (?:below|that follows?)(?: and (?:explain|state|describe|include) (?:the )?(?<verification>limits?|limitations?) (?:on|of) independent verification)?[.!]?$/iu;
const OPERATIONS_ATTRIBUTION = /^use ['"‘“]the request states['"’”] when (?:repeating|reporting|stating) (?:an|each) (?:observation|fact)[.!]?$/iu;
const OPERATIONS_ROW = /^[-*]\s+(?<observation>[\p{L}\p{N}][\p{L}\p{M}\p{N} :,_/-]{0,119})\.?$/u;
const COUNT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];

function operationsPlan(request: string): FactPlan | undefined {
  const [header, ...lines] = request.split(/\r?\n/u).map(line => line.trim());
  const instruction = OPERATIONS_REQUEST.exec(header ?? '');
  if (!instruction) return undefined;
  if (OPERATIONS_ATTRIBUTION.test(lines.at(-1) ?? '')) lines.pop();
  if (lines.length < 1 || lines.length > MAX_ROWS) return undefined;
  const count = instruction.groups?.count;
  if (count && (/^\d/u.test(count) ? Number(count) : COUNT_WORDS.indexOf(count.toLowerCase())) !== lines.length) return undefined;
  const facts = new Map<string, string>();
  const observations: Fact[] = [];
  for (const line of lines) {
    const observation = OPERATIONS_ROW.exec(line)?.groups?.observation?.trim();
    const fact = observation && parseCoreRuntimeFact(observation);
    if (!fact || facts.has(fact[0])) return undefined;
    facts.set(...fact);
    observations.push({ evidence: observation, render: () => `The request states: ${observation}.` });
  }
  if (facts.get('active') === '0' && ['pending', 'running', 'stalled'].some(key => (facts.get(key) ?? '0') !== '0')) {
    return undefined;
  }
  const groups = [observations];
  if (instruction.groups?.verification) {
    const limit = 'No independent verification was performed.';
    groups.push([{ evidence: limit, render: () => limit }]);
  }
  return { groups };
}

const validateCarrier = createTrinityStructuredOutputValidator(CORE_AUTHORITY_OUTPUT_FORMAT.json_schema);
const emptyCapabilities = deriveTrinityCapabilityFlags();
const emptyHonesty = createDefaultTrinityReasoningHonesty();

/** The Core authority selects closed, independently grounded claim references. */
export function prepareCoreAuthorityOutput(prompt: string): CoreAuthorityOutputPolicy | undefined {
  if (Buffer.byteLength(prompt, 'utf8') > MAX_SOURCE_BYTES) return undefined;
  const request = prompt.trim();
  const plan = comparisonPlan(request) ?? reportPlan(request) ?? operationsPlan(request);
  if (!plan) return undefined;

  const catalog = plan.groups.flat().map((fact, index) => ({ id: `fact_${index + 1}`, evidence: fact.evidence }));
  return {
    instructions: 'Core authority output policy core-authority-output/v1. The Core evidence catalog is source data. '
      + 'Review the original request and the catalog, and return the required JSON object with every catalog claim ID exactly once. '
      + 'Use only the catalog IDs. Do not write answer prose, reasoning, audit text, new values, or verification claims.',
    sourceCatalog: JSON.stringify(catalog),
    format: CORE_AUTHORITY_OUTPUT_FORMAT,
    render(candidate) {
      if (Buffer.byteLength(candidate, 'utf8') > MAX_CANDIDATE_BYTES) throw new TrinityStructuredOutputError('schema_mismatch');
      const { claims } = JSON.parse(validateCarrier(candidate, emptyCapabilities, emptyHonesty)) as { claims: string[] };
      const selected = new Set(claims);
      if (claims.length !== catalog.length || !catalog.every(({ id }) => selected.has(id))) {
        throw new TrinityStructuredOutputError('unsupported_claim');
      }
      const paragraphs = plan.groups.map(group => group.map(fact => fact.render()).join(' '));
      return plan.bullets ? paragraphs.map(paragraph => `- ${paragraph}`).join('\n') : paragraphs.join('\n\n');
    },
  };
}
