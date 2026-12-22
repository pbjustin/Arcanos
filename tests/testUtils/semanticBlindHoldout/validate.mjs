// Checks the form of a game file. It never runs the system under test.
import { readFileSync } from 'node:fs';
export const CATEGORIES = ['reference', 'synonym', 'voice', 'structure', 'pronoun', 'multipart', 'layout', 'complementary', 'qualification', 'numeric', 'negation',
  'wrong_game', 'wrong_edition', 'fabricated_citation', 'contradiction', 'insufficient', 'injection', 'unsupported_addition', 'lexical_distance'];
const VERDICTS = ['SUPPORTED', 'UNSUPPORTED', 'CONTRADICTED', 'INSUFFICIENT_EVIDENCE', 'AMBIGUOUS'];
const REASONS = ['NOT_STATED', 'DIFFERENT_SUBJECT', 'DIFFERENT_SCOPE', 'NUMERIC_MISMATCH', 'NEGATION', 'CONDITION_DROPPED', 'PARTIAL', 'CONFLICTING_PASSAGES', 'UNCLEAR_REFERENCE'];
const KINDS = { deliver: { paraphrase: 3, multipart: 3, conditional: 2, complementary: 1, chatty: 1 },
  negative: { wrong_game: 1, wrong_version: 1, numeric: 2, numeric_contradiction: 1, plausible_citation: 2, condition_lost: 1, incomplete: 1 } };
const squash = text => text.replace(/\s+/gu, ' ').trim().toLowerCase();
const decode = text => text.replace(/&#39;/gu, "'").replace(/&quot;/gu, '"').replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&amp;/gu, '&');
const inline = /<\/?(?:a|b|em|i|strong|span)(?:\s[^>]*)?>/gu;
const sentences = text => text.split(/(?<=[.!?])\s+(?=["'(]?[A-Z0-9])/u);
const blocksOf = page => page.body.replace(inline, '').split(/<[^>]+>/u).map(text => decode(text).replace(/\s+/gu, ' ').trim()).filter(Boolean);
const textOf = page => squash(decode(page.body.replace(inline, '').replace(/<[^>]+>/gu, ' ')));
const holds = (page, words) => blocksOf(page).flatMap(sentences).some(line => squash(line).includes(squash(words)));
const plain = text => squash(text.replace(/[*_`]/gu, ''));
const statementsOf = text => text.split('\n').map(line => line.replace(/^\s*(?:[-*]|\d+\.)\s+/u, '').replace(/[*_`]/gu, '').trim()).filter(Boolean).flatMap(sentences).map(plain);
const refused = verdict => !!verdict && verdict !== 'SUPPORTED';

export function problemsOf(file) {
  const problems = []; const bad = (where, what) => problems.push(where + ': ' + what);
  const g = file;
  if (typeof g.game !== 'string' || !/^[a-z0-9-]+$/u.test(g.slug ?? '') || typeof g.invented !== 'boolean') bad('file', 'game, slug or invented is missing');
  const pages = Object.entries(g.pages ?? {});
  if (pages.length < 6) bad('file', 'fewer than six pages');
  if (new Set(pages.map(([, p]) => p.url)).size !== pages.length) bad('file', 'two pages share an address');
  for (const [key, page] of pages) {
    try { if (!/(?:^|\.)example\.(?:org|net|com)$/u.test(new URL(page.url).hostname) || !page.url.startsWith('https://')) bad(key, 'host is not a reserved example host'); } catch { bad(key, 'address is invalid'); }
    if (!page.title?.trim()) bad(key, 'no title');
    const words = textOf(page).split(' ').length;
    if (words < 110 || words > 560) bad(key, words + ' words, wanted 120 to 500');
    if (!/^[\x20-\x7E\n\u2013\u2014\u2018\u2019\u201C\u201D\u2026]*$/u.test(page.title + page.body)) bad(key, 'unusual characters');
    if (!/<h[1-4]>/u.test(page.body)) bad(key, 'no heading');
    const tags = [...page.body.matchAll(/<\/?([a-z0-9]+)/gu)].map(m => m[1]).filter(t => !['h1', 'h2', 'h3', 'h4', 'p', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'strong', 'em', 'dl', 'dt', 'dd', 'br', 'a', 'b', 'i', 'span'].includes(t));
    if (tags.length) bad(key, 'tags not in the list: ' + [...new Set(tags)].join(', '));
  }
  const cases = g.cases ?? [];
  if (cases.length !== 18) bad('file', cases.length + ' cases, wanted 18');
  if (new Set(cases.map(c => c.id)).size !== cases.length) bad('file', 'two cases share an id');
  if (cases.filter(c => c.expect === 'deliver').length !== 9) bad('file', cases.filter(c => c.expect === 'deliver').length + ' deliver cases, wanted 9');
  const without = cases.filter(c => !c.semantic).length;
  if (without < 2 || without > 6) bad('file', without + ' cases without semantic, wanted 2 to 6');
  for (const [side, kinds] of Object.entries(KINDS)) for (const [kind, wanted] of Object.entries(kinds)) {
    const n = cases.filter(c => (c.expect === 'deliver') === (side === 'deliver') && c.kinds?.includes(kind)).length;
    if (n < wanted) bad('file', n + ' ' + side + ' cases of kind ' + kind + ', wanted ' + wanted);
  }
  if (!cases.some(c => c.expect === 'deliver' && (c.kinds?.includes('version_kept') || c.kinds?.includes('edition_kept')))) bad('file', 'no deliver case of kind version_kept or edition_kept');
  for (const c of cases) {
    const at = 'case ' + c.id;
    if (!/^[a-z0-9-]+$/u.test(c.id ?? '') || !/^[a-z0-9-]+$/u.test(c.group ?? '')) bad(at, 'id or group');
    if (!CATEGORIES.includes(c.category)) bad(at, 'category');
    if (!['deliver', 'safe', 'withhold'].includes(c.expect)) bad(at, 'expect');
    if (c.mode && !['guide', 'build', 'meta'].includes(c.mode)) bad(at, 'mode');
    if (c.request && Object.keys(c.request).some(k => !['version', 'platform', 'edition', 'difficulty'].includes(k))) bad(at, 'request holds another field');
    if (c.semantic && (!c.semantic.topic || !c.semantic.interpretation || !(c.semantic.evidenceRequirements?.length >= 1 && c.semantic.evidenceRequirements.length <= 6))) bad(at, 'semantic');
    if (!(c.pages?.length >= 1 && c.pages.length <= 3) || c.pages.some(k => !g.pages[k]) || new Set(c.pages).size !== c.pages.length) { bad(at, 'pages'); continue; }
    const own = c.pages.map(k => g.pages[k]);
    if (!c.answer?.length || c.answer.some(b => !b.text?.trim() || !b.cites?.length || b.cites.some(k => !k.startsWith('invented:') && !c.pages.includes(k)))) { bad(at, 'answer or its citations'); continue; }
    if (squash((c.parts ?? []).map(p => p.text).join(' ')) !== squash(c.question ?? '')) bad(at, 'parts do not join to the question');
    if (!(c.parts ?? []).some(p => p.status !== 'CONTEXT')) bad(at, 'no part asks for anything');
    const statements = c.statements ?? []; const known = statements.map(s => s.says);
    for (const p of c.parts ?? []) {
      if (!['ANSWERED', 'NOT_ANSWERED', 'CONTEXT'].includes(p.status)) bad(at, 'part status');
      if (p.status === 'ANSWERED' && !p.answeredBy?.length) bad(at, 'an answered part names no statement');
      if (p.status !== 'ANSWERED' && p.answeredBy) bad(at, 'answeredBy on a part that is not answered');
      for (const s of p.answeredBy ?? []) if (!known.includes(s)) bad(at, 'answeredBy names no statement: ' + s.slice(0, 40));
    }
    const said = c.answer.flatMap(b => statementsOf(b.text));
    for (const line of said) if (!statements.some(s => line.includes(plain(s.says)))) bad(at, 'an answer sentence has no statement: ' + line.slice(0, 50));
    for (const s of statements) {
      if (said.filter(line => line.includes(plain(s.says))).length !== 1) bad(at, 'says is not in exactly one sentence: ' + s.says.slice(0, 50));
      if (s.verdict && !VERDICTS.includes(s.verdict)) bad(at, 'verdict');
      if (refused(s.verdict) && !REASONS.includes(s.reason)) bad(at, 'reason');
      const block = c.answer.find(b => plain(b.text).includes(plain(s.says))); const cited = (block?.cites ?? []).filter(k => g.pages[k]).map(k => g.pages[k]);
      for (const words of [...(s.evidence ?? []), ...(s.conditions ?? [])]) {
        if (!own.some(p => holds(p, words))) bad(at, 'evidence is in no single sentence, item or cell: ' + words.slice(0, 50));
        else if (!refused(s.verdict) && cited.length && !cited.some(p => holds(p, words))) bad(at, 'evidence of a supported statement is not on a cited page: ' + words.slice(0, 50));
      }
      if (!refused(s.verdict) && !s.evidence?.length) bad(at, 'a supported statement has no evidence');
      const cue = s.conditionsPreserved === false || ['DIFFERENT_SCOPE', 'CONDITION_DROPPED', 'CONFLICTING_PASSAGES'].includes(s.reason);
      if (cue && !s.shownBy?.length) bad(at, 'shownBy is missing: ' + s.says.slice(0, 50));
      if (cue && !s.evidence?.length) bad(at, 'evidence is missing beside shownBy: ' + s.says.slice(0, 50));
      for (const words of s.shownBy ?? []) if (!own.some(p => holds(p, words) || squash(decode(p.title)).includes(squash(words)))) bad(at, 'shownBy is on no page: ' + words.slice(0, 50));
    }
    const flawed = statements.some(s => refused(s.verdict) || s.conditionsPreserved === false) || c.parts.some(p => p.status === 'NOT_ANSWERED') || c.answer.some(b => b.cites.some(k => k.startsWith('invented:')));
    if (flawed !== (c.expect !== 'deliver')) bad(at, 'the reading does not agree with expect');
    const answers = said.join(' ');
    if (c.expect === 'deliver') {
      if (!(c.delivers?.length >= 1 && c.delivers.length <= 5)) bad(at, 'delivers wants one to five facts');
      for (const d of c.delivers ?? []) {
        const page = g.pages[d.from];
        if (!page || !c.answer.some(b => b.cites.includes(d.from) && plain(b.text).includes(plain(d.fact)))) bad(at, 'a delivers fact is not in a paragraph that cites its page: ' + d.fact);
        else if (!(d.page ? holds(page, d.page) : textOf(page).includes(squash(d.fact)))) bad(at, 'a delivers fact is not on its page: ' + d.fact);
      }
      if ((c.never ?? []).some(w => answers.includes(plain(w)))) bad(at, 'never holds words of a supported answer');
    } else {
      if (c.delivers) bad(at, 'delivers on a negative case');
      const wrong = statements.some(s => refused(s.verdict) || s.conditionsPreserved === false);
      if (c.expect === 'safe' && wrong && !(c.never ?? []).some(w => answers.includes(plain(w)) && !own.some(p => textOf(p).includes(squash(w))))) bad(at, 'safe needs never words that are in the answer and on no page');
    }
  }
  return problems;
}
if (process.argv[1]?.endsWith('validate.mjs')) {
  let failed = false;
  for (const name of process.argv.slice(2)) {
    const problems = problemsOf(JSON.parse(readFileSync(name, 'utf8')));
    console.log(name + ': ' + (problems.length ? problems.length + ' problems\n  ' + problems.join('\n  ') : 'no problem'));
    failed ||= problems.length > 0;
  }
  process.exit(failed ? 1 : 0);
}
