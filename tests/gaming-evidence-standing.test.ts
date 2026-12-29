import { describe, expect, it } from '@jest/globals';
import { createGamingEvidenceStanding, gamingAsksForPresentState, gamingFollowsFrom, gamingIsAboutOtherGame, gamingPageRecord } from '../src/shared/gaming/gamingEvidenceStanding.js';
import { gamingQuestionSubject } from '../src/shared/gaming/gamingReadingQuestion.js';

const NOW = Date.parse('2026-12-29');
type Said = [text: string, ...headings: string[]];
type Page = [Parameters<typeof gamingPageRecord>[0], ...Said[]];
const flask = 'How much health does the Tide Flask restore?';
const cost = 'How much does the Tide Flask cost?';
const king = 'How much health does the Marsh King have?';
const hound = 'How much health does Wailing Grasp take from my Bone Hound?';

/** The statements of some pages, each named after its page and its place there: "2.0" opens the second page. A last heading with a colon is the line above a table. */
function judge(question: string, pages: readonly Page[], now: number | undefined = NOW) {
  const statements = pages.flatMap(([, ...said], page) => said.map(([text, ...above], at) => ({ key: `${page + 1}.${at}`, text, source: page + 1, title: pages[page][0].title ?? 'Notes',
    headings: above.filter(line => !line.endsWith(':')), ...(above.at(-1)?.endsWith(':') ? { intro: above.at(-1) } : {}) })));
  const standing = createGamingEvidenceStanding({ statements, records: pages.map(([source]) => gamingPageRecord(source)), subject: gamingQuestionSubject(question), now });
  return { statements, standing, at: (key: string) => statements.find(item => item.key === key)! };
}

/** What is replaced by what ("2.0 <- 1.0", with "?" where no page says how it is now), and what remains undecided between the others. */
function found(question: string, pages: readonly Page[]): string[] {
  const { statements, standing } = judge(question, pages);
  return [...statements.flatMap(item => {
    const change = standing.replacement(item);
    return change ? [`${item.key} <- ${change.by.key}${change.present ? '' : '?'}${change.now ? ' now ' + change.now.key : ''}`] : [];
  }), ...statements.flatMap((left, index) => statements.slice(index + 1).flatMap(right => {
    const relation = standing.replacement(left) || standing.replacement(right) ? undefined : standing.relation(left, right);
    return relation ? [`${left.key} ${relation} ${right.key}`] : [];
  }))];
}

describe('two pages that give different states of one thing', () => {
  it.each<[string, string, Page[], string[]]>([
    ['the old amount in the same words', hound, [
      [{ publishedAt: '2026-08-02' }, ["Since the game update of July 15, 2026, Wailing Grasp sacrifices 50% of the Bone Hound's health to heal you, and the hound survives."], ["Before the game update of July 15, 2026, Wailing Grasp sacrificed 100% of the Bone Hound's health and destroyed it."]],
      [{ publishedAt: '2024-03-02' }, ["Wailing Grasp sacrifices 100% of the Bone Hound's health, so you have to summon a new hound afterwards."]]], ['2.0 <- 1.0']],
    ['the old amount in other words', hound, [
      [{ publishedAt: '2026-08-02' }, ["Since the game update of July 15, 2026, Wailing Grasp sacrifices 50% of the Bone Hound's health."], ["Before the game update of July 15, 2026, Wailing Grasp sacrificed 100% of the Bone Hound's health."]],
      [{ publishedAt: '2024-03-02' }, ['Wailing Grasp costs the hound 100% of its health.']]], ['2.0 <- 1.0']],
    ['reported on a third page', flask, [[{ publishedAt: '2024-03-02' }, ['The Tide Flask restores 40 health.']], [{ publishedAt: '2026-08-02' }, ['The Tide Flask restores 20 health.']],
      [{ publishedAt: '2026-07-20' }, ['The health that the Tide Flask restores was changed from 40 to 20.']]], ['1.0 <- 3.0']],
    ['a newer page without a word about a change', flask, [[{ publishedAt: '2024-03-02' }, ['The Tide Flask restores 40 health.']], [{ publishedAt: '2026-08-02' }, ['The Tide Flask restores 20 health.']]], ['1.0 opposite 2.0']],
    ['an old amount after the change', flask, [[{ publishedAt: '2026-08-02' }, ['Since the July 15, 2026 update the Tide Flask restores 20 health.']], [{ publishedAt: '2026-10-01' }, ['The Tide Flask restores 40 health.']]], ['1.0 opposite 2.0']],
    ['an old amount by name after the report', flask, [[{ publishedAt: '2026-08-02' }, ['The Tide Flask was changed from 40 to 20 health.']], [{ publishedAt: '2026-10-01' }, ['The Tide Flask restores 40 health.']]], ['1.0 opposite 2.0']],
    ['no date and no old amount by name', flask, [[{ publishedAt: '2026-08-02' }, ['Since the July 15, 2026 update the Tide Flask restores 20 health.']], [{}, ['The Tide Flask restores 40 health.']]], ['1.0 opposite 2.0']],
    ['no date but the old amount by name', flask, [[{ publishedAt: '2026-08-02' }, ['The health that the Tide Flask restores was changed from 40 to 20.']], [{}, ['The Tide Flask restores 40 health.']]], ['2.0 <- 1.0']],
    ['no dates at all, old amount by name', flask, [[{}, ['The health that the Tide Flask restores was changed from 40 to 20.']], [{}, ['The Tide Flask restores 40 health.']]], ['2.0 <- 1.0']],
    ['another platform', flask, [[{ publishedAt: '2026-08-02', freshnessMetadata: { platforms: ['PC'] } }, ['Since patch 1.4 the Tide Flask restores 20 health.']], [{ publishedAt: '2024-03-02', freshnessMetadata: { platforms: ['PlayStation 5'] } }, ['The Tide Flask restores 40 health.']]], ['1.0 other_case 2.0']],
    ['the same platform', flask, [[{ publishedAt: '2026-08-02', freshnessMetadata: { platforms: ['PC'] } }, ['Since patch 1.4 the Tide Flask restores 20 health.']], [{ publishedAt: '2024-03-02', freshnessMetadata: { platforms: ['PC'] } }, ['The Tide Flask restores 40 health.']]], ['2.0 <- 1.0']],
    ['a change on one platform only', flask, [[{ publishedAt: '2026-08-02' }, ['Since patch 1.4 the Tide Flask restores 20 health on PC.']], [{ publishedAt: '2024-03-02' }, ['The Tide Flask restores 40 health.']]], ['1.0 other_case 2.0']],
    ['another edition', flask, [[{ publishedAt: '2026-08-02', edition: 'Java' }, ['Since patch 1.4 the Tide Flask restores 20 health.']], [{ publishedAt: '2024-03-02', edition: 'Bedrock' }, ['The Tide Flask restores 40 health.']]], ['1.0 other_case 2.0']],
    ['two releases', 'How much health do Amber Shrines restore?', [[{}, ['In patch 1.2 Amber Shrines restore 20 health.']], [{}, ['Since update 1.4, Amber Shrines restore 40 health.']]], ['1.0 other_case 2.0']],
    ['two releases by their metadata', flask, [[{ freshnessMetadata: { patch: '1.2' } }, ['The Tide Flask restores 40 health.']], [{ freshnessMetadata: { patch: '1.4' } }, ['The Tide Flask restores 20 health.']]], ['1.0 other_case 2.0']],
    ['a change that was taken back', flask, [[{ publishedAt: '2026-08-02' }, ['July 2025: the health that the Tide Flask restores was raised from 40 to 60.', 'Version history'], ['July 2026: the health that the Tide Flask restores was lowered from 60 to 40.', 'Version history']], [{ publishedAt: '2024-03-02' }, ['The Tide Flask restores 40 health.']]], ['1.0 <- 1.1']],
    ['another ring in the log', 'How long is the cooldown of the Ember Ring?', [[{ publishedAt: '2026-08-02' }, ['The cooldown of the Frost Ring was changed from 2 to 3 seconds.']], [{ publishedAt: '2024-03-02' }, ['The Ember Ring has a cooldown of 2 seconds.']]], []],
    ['the ring as the heading of the log', 'How long is the cooldown of the Ember Ring?', [[{ publishedAt: '2026-08-02' }, ['Cooldown changed from 2 to 3 seconds.', 'Ember Ring']], [{ publishedAt: '2024-03-02' }, ['The Ember Ring has a cooldown of 2 seconds.']]], ['2.0 <- 1.0']],
    ['another ring as the heading of the log', 'How long is the cooldown of the Ember Ring?', [[{ publishedAt: '2026-08-02' }, ['Cooldown changed from 2 to 3 seconds.', 'Frost Ring']], [{ publishedAt: '2024-03-02' }, ['The Ember Ring has a cooldown of 2 seconds.']]], []],
    ['another amount of the same thing', flask, [[{ publishedAt: '2026-08-02' }, ['Tide Flask: cost lowered from 40 to 30.']], [{ publishedAt: '2024-03-02' }, ['The Tide Flask restores 40 health.']]], []],
    ['a word of the new page', flask, [[{ publishedAt: '2026-08-02' }, ['The Tide Flask now restores 20 health.']], [{ publishedAt: '2024-03-02' }, ['The Tide Flask restores 40 health.']]], ['2.0 <- 1.0']],
    ['a word of a page without a date', flask, [[{}, ['The Tide Flask now restores 20 health.']], [{ publishedAt: '2024-03-02' }, ['The Tide Flask restores 40 health.']]], ['1.0 opposite 2.0']],
    ['a word of the story', 'Can I enter Stormfall Castle?', [[{ publishedAt: '2026-08-02' }, ['The guard no longer blocks Stormfall Castle.']], [{ publishedAt: '2024-03-02' }, ['The guard blocks Stormfall Castle.']]], ['1.0 opposite 2.0']],
    ['an effect that ended', 'Does the Ember Ring break stuns?', [[{ publishedAt: '2026-08-02' }, ['Since patch 1.4 the Ember Ring no longer breaks stuns.']], [{ publishedAt: '2024-03-02' }, ['The Ember Ring breaks stuns.']]], ['2.0 <- 1.0']],
    ['an effect of the past', 'Does the Ember Ring break stuns?', [[{ publishedAt: '2026-08-02' }, ['The Ember Ring used to break stuns.']], [{ publishedAt: '2024-03-02' }, ['The Ember Ring breaks stuns.']]], ['2.0 <- 1.0?']],
    ['a change at one place', 'How much does the Amber Lamp cost?', [[{ publishedAt: '2026-08-02' }, ['Since patch 2.1 the Amber Lamp costs 60 shells at the harbour.']], [{ publishedAt: '2024-03-02' }, ['The Amber Lamp costs 40 shells, but only at the mill.']]], []],
    ['a table of an old page', flask, [[{ publishedAt: '2026-08-02' }, ['Since patch 1.4 the Tide Flask restores 20 health.']], [{ publishedAt: '2024-03-02' }, ['Item: Tide Flask; Health: 40'], ['Item: Ember Ring; Health: 5']]], ['2.0 <- 1.0']],
    ['its own change log', flask, [[{ title: 'Tide Flask', publishedAt: '2026-08-02' }, ['The Tide Flask restores 40 health.', 'Effect'], ['July 15, 2026: the health that the Tide Flask restores was reduced from 60 to 40.', 'Version history']]], []],
    ['an old line beside its change log', flask, [[{ title: 'Tide Flask', publishedAt: '2026-08-02' }, ['The Tide Flask restores 60 health.', 'Effect'], ['July 15, 2026: health reduced from 60 to 40.', 'Version history']]], ['1.0 <- 1.1']],
    ['two changes in a row', flask, [[{ publishedAt: '2022-04-01' }, ['Since the March 2022 update the Tide Flask restores 40 health.']], [{ publishedAt: '2026-08-02' }, ['Since the July 2026 update the Tide Flask restores 20 health.']]], ['1.0 <- 2.0']],
    ['the same amount', flask, [[{ publishedAt: '2024-03-02' }, ['The Tide Flask restores 40 health.']], [{ publishedAt: '2026-08-02' }, ['Since patch 1.4 the Tide Flask restores 40 health.']]], []],
    ['a cork for the flask', flask, [[{ publishedAt: '2026-08-02' }, ['Since patch 1.4 the Coral Cork on a Tide Flask restores 20 health.']], [{ publishedAt: '2024-03-02' }, ['The Tide Flask restores 40 health.']]], []],
    ['a question without capitals', 'how much health does the tide flask restore', [[{ publishedAt: '2026-08-02' }, ['The health that the Tide Flask restores was changed from 40 to 20.']], [{ publishedAt: '2024-03-02' }, ['The Tide Flask restores 40 health.']]], ['2.0 <- 1.0']],
    ['two pages for hard and normal', 'How much health does the Marsh King have?', [[{}, ['The Marsh King has 400 health.', 'Stats']], [{}, ['The Marsh King has 900 health.', 'Hard mode']]], ['1.0 other_case 2.0']],
    ['two shops on two pages', cost, [[{}, ['The Tide Flask costs 9 pearls.', 'Harbor shop']], [{}, ['The Tide Flask costs 14 pearls.', 'Isle shop']]], ['1.0 other_case 2.0']],
    ['a change without an amount', flask, [[{ publishedAt: '2026-08-02' }, ['The July 2026 update lowered the health that the Tide Flask restores.']], [{ publishedAt: '2026-01-10' }, ['The Tide Flask restores 40 health.']]], ['2.0 <- 1.0?']],
    ['a change by an amount', cost, [[{ publishedAt: '2026-08-02' }, ['The July 2026 update lowered the price of the Tide Flask by 10 pearls.']], [{ publishedAt: '2026-01-10' }, ['The Tide Flask costs 40 pearls.']]], ['2.0 <- 1.0?']],
    ['a shorter cooldown without an amount', 'How long is the cooldown of the Ember Ring?', [[{ publishedAt: '2026-08-02' }, ['The July 2026 update reduced the cooldown of the Ember Ring.']], [{ publishedAt: '2026-01-10' }, ['The Ember Ring has a cooldown of 20 seconds.']]], ['2.0 <- 1.0?']],
    ['a change of the price only', flask, [[{ publishedAt: '2026-08-02' }, ['The July 2026 update lowered the price of the Tide Flask.']], [{ publishedAt: '2026-01-10' }, ['The Tide Flask restores 40 health.']]], []],
    ['a change without an amount before the page', flask, [[{ publishedAt: '2026-08-02' }, ['The July 2026 update lowered the health that the Tide Flask restores.']], [{ publishedAt: '2026-10-10' }, ['The Tide Flask restores 40 health.']]], []],
    ['a change without an amount and no date', flask, [[{ publishedAt: '2026-08-02' }, ['The July 2026 update lowered the health that the Tide Flask restores.']], [{}, ['The Tide Flask restores 40 health.']]], []],
    ['a change without an amount on its own page', flask, [[{ publishedAt: '2026-08-02' }, ['The Tide Flask restores 40 health.'], ['The July 2026 update lowered the health that the Tide Flask restores.']]], []],
    ['a change without an amount and a page since', flask, [[{ publishedAt: '2026-08-02' }, ['The July 2026 update lowered the health that the Tide Flask restores.']], [{ publishedAt: '2026-01-10' }, ['The Tide Flask restores 40 health.']], [{ publishedAt: '2026-10-10' }, ['The Tide Flask restores 25 health.']]], ['2.0 <- 1.0 now 3.0']],
    ['a change without an amount and two pages since', flask, [[{ publishedAt: '2026-08-02' }, ['The July 2026 update lowered the health that the Tide Flask restores.']], [{ publishedAt: '2026-01-10' }, ['The Tide Flask restores 40 health.']], [{ publishedAt: '2026-09-10' }, ['The Tide Flask restores 25 health.']], [{ publishedAt: '2026-10-10' }, ['The Tide Flask restores 20 health.']]], ['2.0 <- 1.0 now 4.0', '3.0 opposite 4.0']],
    ['a fixed error', flask, [[{ publishedAt: '2026-08-02' }, ['The July 2026 update fixed an error where the Tide Flask restored no health.']], [{ publishedAt: '2026-01-10' }, ['The Tide Flask restores 40 health.']]], []],
    ['a fixed error that the old page still describes', 'Does the Ember Ring break stuns?', [[{ publishedAt: '2026-08-02' }, ['The July 2026 update fixed an error where the Ember Ring did not break stuns.']], [{ publishedAt: '2026-01-10' }, ['The Ember Ring does not break stuns.']]], ['2.0 <- 1.0?']],
    ['a new place to buy it', cost, [[{ publishedAt: '2026-08-02' }, ['Since the July 2026 update the harbor smith sells the Tide Flask.']], [{ publishedAt: '2026-01-10' }, ['The Tide Flask costs 40 pearls.']]], []],
    ['a fight between players and one against monsters', 'How much damage does the Ember Ring give?', [[{}, ['The Ember Ring gives 10% damage.', 'PvP']], [{}, ['The Ember Ring gives 15% damage.', 'PvE']]], ['1.0 other_case 2.0']],
    ['two levels on two pages', 'How much damage does the Ember Tower deal?', [[{}, ['The Ember Tower deals 10 damage.', 'Level 1']], [{}, ['The Ember Tower deals 90 damage.', 'Level 5']]], ['1.0 other_case 2.0']],
    ['another level in the report', 'How much damage does the Ember Tower deal?', [[{ publishedAt: '2026-08-02' }, ['Since the July 2026 update the Ember Tower deals 20 damage at level 1.']], [{ publishedAt: '2024-03-02' }, ['The Ember Tower deals 90 damage at level 5.']]], ['1.0 other_case 2.0']],
    ['a change in the section of one edition', flask, [[{ publishedAt: '2026-08-02' }, ['Since the July 2026 update the Tide Flask restores 20 health.', 'Java Edition']], [{ publishedAt: '2024-03-02' }, ['The Tide Flask restores 40 health.']]], ['1.0 other_case 2.0']],
    ['two editions as headings of two pages', flask, [[{}, ['The Tide Flask restores 40 health.', 'Java Edition']], [{}, ['The Tide Flask restores 30 health.', 'Bedrock Edition']]], ['1.0 other_case 2.0']],
    ['a report under a dated heading', flask, [[{}, ['The Tide Flask now restores 20 health.', 'July 2026']], [{ publishedAt: '2024-03-02' }, ['The Tide Flask restores 40 health.']]], ['2.0 <- 1.0']],
    ['a name in another case', 'Which healing items are any good?', [[{ publishedAt: '2026-08-02' }, ['Since the July 2026 update Wailing Grasp takes half of the health of the Bone Hound.']], [{ publishedAt: '2024-03-02' }, ["Wailing Grasp takes 100% of the Bone Hound's health."]]], ['2.0 <- 1.0']],
    ['two reports of two updates', flask, [[{ publishedAt: '2025-08-02' }, ['July 2025: the health that the Tide Flask restores was raised from 40 to 60.']], [{ publishedAt: '2024-03-02' }, ['The Tide Flask restores 40 health.']], [{ publishedAt: '2026-08-02' }, ['Since the July 2026 update the Tide Flask restores 50 health.']]], ['1.0 <- 3.0', '2.0 <- 3.0']],
    ['two updates in the log of one page', flask, [[{ publishedAt: '2026-08-02' }, ['July 2025: the health that the Tide Flask restores was raised from 40 to 60.', 'Version history'], ['July 2026: the health that the Tide Flask restores was lowered from 60 to 50.', 'Version history']]], ['1.0 <- 1.1']],
    ['two sections of a log', flask, [[{ publishedAt: '2026-08-02' }, ['The health that the Tide Flask restores was raised from 40 to 60.', 'January 2026'], ['The health that the Tide Flask restores was lowered from 60 to 50.', 'July 2026']]], ['1.0 <- 1.1']],
    ['two releases in a log with days', flask, [[{ publishedAt: '2026-08-02' }, ['The Tide Flask now restores 60 health.', 'Patch 1.3 (January 12, 2026)'], ['The Tide Flask now restores 50 health.', 'Patch 1.4 (July 15, 2026)']]], ['1.0 <- 1.1']],
    ['two releases in a log without days', flask, [[{ publishedAt: '2026-08-02' }, ['The Tide Flask now restores 60 health.', 'Patch 1.3'], ['The Tide Flask now restores 50 health.', 'Patch 1.4']]], []],
    ['a change since a release and an old page for the one before', flask, [[{ publishedAt: '2026-08-02' }, ['Since patch 1.4 the Tide Flask restores 20 health.']], [{ publishedAt: '2025-11-02', patchVersion: '1.2' }, ['The Tide Flask restores 40 health.']]], ['2.0 <- 1.0']],
    ['two updates of two measures', flask, [[{ publishedAt: '2025-08-02' }, ['July 2025: the health that the Tide Flask restores was raised from 40 to 60.']], [{ publishedAt: '2026-08-02' }, ['July 2026: the price of the Tide Flask was raised from 10 to 20.']]], []],
    ['two updates of two measures without units', flask, [[{ publishedAt: '2025-08-02' }, ['Since the January 2025 update the health of the Tide Flask is 60.']], [{ publishedAt: '2026-08-02' }, ['Since the July 2026 update the price of the Tide Flask is 14.']]], []],
    ['a lower price without an amount', cost, [[{ publishedAt: '2026-08-02' }, ['The July 2026 update lowered the price of the Tide Flask.']], [{ publishedAt: '2026-01-10' }, ['The Tide Flask costs 40 pearls.']]], ['2.0 <- 1.0?']],
    ['another seller in the report', cost, [[{ publishedAt: '2026-08-02' }, ['The price that Tom asks for the Tide Flask was raised from 9 to 14 pearls.']], [{ publishedAt: '2024-03-02' }, ['Mira sells the Tide Flask for 9 pearls.']]], []],
    ['a question that names neither page', 'Which healing items are any good?', [[{ publishedAt: '2026-08-02' }, ['Since the July 2026 update the Tide Flask restores 20 health.']], [{ publishedAt: '2024-03-02' }, ['The Tide Flask restores 40 health.']]], ['2.0 <- 1.0']],
    ['a question whose words stand in one of the titles', 'Which healing hound is any good?', [[{ title: 'Skills', publishedAt: '2026-08-02' }, ["Since the July 2026 update Wailing Grasp takes 50% of the Bone Hound's health."]], [{ title: 'Healing with a hound', publishedAt: '2024-03-02' }, ["Wailing Grasp takes 100% of the Bone Hound's health."]]], ['2.0 <- 1.0']],
    ['a question that names neither of two things', 'Which healing items are any good?', [[{ publishedAt: '2026-08-02' }, ['Since the July 2026 update the Coral Flask restores 20 health.']], [{ publishedAt: '2024-03-02' }, ['The Tide Flask restores 40 health.']]], []],
    ['half and its percentage on two pages', 'How much health does the Wailing Grasp take?', [[{}, ['The Wailing Grasp takes half of the health.']], [{}, ['The Wailing Grasp takes 50% of the health.']]], []]
  ])('%s', (_name, question, pages, expected) => {
    expect(found(question, pages).sort()).toEqual([...expected].sort());
  });
});

describe('two statements of one page', () => {
  const both = (question: string, left: Said, right: Said) => { const { statements: [one, other], standing } = judge(question, [[{}, left, right]]);
    return [standing.relation(one, other), standing.relation(other, one), standing.replacement(one), standing.replacement(other)]; };

  it.each<[string, string, Said, Said]>([
    ['two levels in the text', 'How much damage does the Ember Tower deal?', ['At level 1 the Ember Tower deals 10 damage.'], ['At level 5 the Ember Tower deals 90 damage.']],
    ['two levels as headings', 'How much damage does the Ember Tower deal?', ['The Ember Tower deals 10 damage.', 'Level 1'], ['The Ember Tower deals 90 damage.', 'Level 5']],
    ['two difficulties as headings', king, ['The Marsh King has 400 health.', 'Normal mode'], ['The Marsh King has 900 health.', 'Hard mode']],
    ['a difficulty as the only heading', king, ['The Marsh King has 400 health.'], ['The Marsh King has 900 health.', 'Hard mode']],
    ['two bare difficulties as headings', king, ['The Marsh King has 400 health.', 'Easy'], ['The Marsh King has 900 health.', 'Hard']],
    ['a difficulty in the text', king, ['The Marsh King has 400 health.'], ['On Hard the Marsh King has 900 health.']],
    ['two shops as headings', cost, ['The Tide Flask costs 9 pearls.', 'Harbor shop'], ['The Tide Flask costs 14 pearls.', 'Isle shop']],
    ['two shops in the text', cost, ['The Tide Flask costs 9 pearls at the harbor.'], ['The Tide Flask costs 14 pearls on the isle.']],
    ['two merchants', cost, ['Mira sells the Tide Flask for 9 pearls.'], ['Tom sells the Tide Flask for 14 pearls.']],
    ['two items', 'How much does the brass lantern cost?', ['The iron lantern costs 40 coins.'], ['The brass lantern costs 15 coins.']],
    ['two items with a common name', 'How much health does the Frost Wolf have?', ['The Frost Wolf has 80 health.'], ['The Frost Wolf Alpha has 200 health.']],
    ['two things under their headings', 'How many gems does the chest hold?', ['The chest holds 3 gems.', 'Small chest'], ['The chest holds 9 gems.', 'Large chest']],
    ['a pronoun under two headings', 'How many gems does the chest hold?', ['It holds 3 gems.', 'Small chest'], ['It holds 9 gems.', 'Large chest']],
    ['buying and selling', cost, ['The Tide Flask costs 9 pearls.'], ['The Tide Flask sells for 3 pearls.']],
    ['another measure', flask, ['The Tide Flask restores 40 health.'], ['The Tide Flask restores 20 stamina.']],
    ['the same unit in another role', 'What does the Ember Ring do?', ['The Ember Ring takes 40 health.'], ['The Ember Ring restores 15 health.']],
    ['at once and over time', flask, ['The Tide Flask restores 40 health at once.'], ['The Tide Flask restores 60 health over 10 seconds.']],
    ['a condition in the text', flask, ['The Tide Flask restores 40 health.'], ['The Tide Flask restores 80 health when you are below half.']],
    ['with another item', flask, ['The Tide Flask restores 40 health.'], ['The Tide Flask restores 60 health with the Coral Cork.']],
    ['in a fight against players', flask, ['The Tide Flask restores 40 health.'], ['In the arena the Tide Flask restores 20 health.']],
    ['an upgraded one', flask, ['The Tide Flask restores 40 health.'], ['An upgraded Tide Flask restores 60 health.']],
    ['a bound', flask, ['The Tide Flask restores 40 health.'], ['The Tide Flask restores up to 60 health.']],
    ['an estimate', flask, ['The Tide Flask restores 41 health.'], ['The Tide Flask restores about 40 health.']],
    ['each and all', 'How much do the lamps cost?', ['Each lamp costs 5 coins.'], ['All four lamps cost 20 coins.']],
    ['two steps', 'How do I open the Brine Vault?', ['Use 3 keys at the Brine Vault.', 'Step 2'], ['Use 4 keys at the Brine Vault.', 'Step 5']],
    ['two rows for two items', cost, ['Item: Tide Flask; Pearls: 9'], ['Item: Ember Ring; Pearls: 40']],
    ['two rows with a place', cost, ['Item: Tide Flask; Place: Harbor; Pearls: 9'], ['Item: Tide Flask; Place: Isle; Pearls: 14']],
    ['two rows with a level', flask, ['Level: 1; Health: 40', 'Tide Flask'], ['Level: 2; Health: 55', 'Tide Flask']],
    ['two tables below their lead lines', cost, ['Item: Tide Flask; Pearls: 9', 'Prices', 'In the harbor:'], ['Item: Tide Flask; Pearls: 14', 'Prices', 'On the northern isle:']],
    ['before a patch', flask, ['The Tide Flask restores 40 health.'], ['Before patch 1.4 the Tide Flask restored 60 health.']],
    ['its own change log', flask, ['The Tide Flask restores 40 health.'], ['Patch 1.4: the health that the Tide Flask restores was reduced from 60 to 40.', 'Version history']],
    ['an earlier value', flask, ['The Tide Flask restores 40 health.'], ['Previously, the Tide Flask restored 20 health.']],
    ['alone and in a group', king, ['The Marsh King has 1000 health in a solo run.'], ['The Marsh King has 4000 health with four players.']],
    ['an example', flask, ['The Tide Flask restores 40 health.'], ['If you have 200 health, two Tide Flasks restore 80 health.']],
    ['two editions as headings', flask, ['The Tide Flask restores 40 health.', 'Java Edition'], ['The Tide Flask restores 30 health.', 'Bedrock Edition']],
    ['two platforms as headings', flask, ['The Tide Flask restores 40 health.', 'PC'], ['The Tide Flask restores 30 health.', 'PlayStation 5']],
    ['a question of the page', flask, ['The Tide Flask restores 40 health.'], ['Does the Tide Flask restore 60 health?']],
    ['a refuted rumour', flask, ['The Tide Flask restores 40 health.'], ['Some players say that the Tide Flask restores 90 health.']],
    ['first and second upgrade', 'How much does the upgrade of the Tide Flask cost?', ['The first upgrade of the Tide Flask costs 100 shells.'], ['The second upgrade of the Tide Flask costs 250 shells.']],
    ['pieces of a set', 'How much damage does the Ember Set give?', ['Two pieces of the Ember Set give 10% damage.'], ['Four pieces of the Ember Set give 25% damage.']],
    ['after a quest', 'How many charges does the Tide Flask hold?', ['The Tide Flask holds 2 charges.'], ['The Tide Flask holds 3 charges after the harbor quest.']],
    ['two acts as headings', 'How many ingots does the smith sell?', ['The smith sells 4 ingots.', 'Act 1'], ['The smith sells 9 ingots.', 'Act 2']],
    ['two sections on two topics', 'How many pearls does a finished round pay?', ['Each finished round pays 40 pearls.', 'Tide Trials'], ['Each finished round pays 65 pearls.', 'Ember Trials']],
    ['two units of the same time', 'How long is the cooldown of the Ember Ring?', ['The Ember Ring has a cooldown of 2 minutes.'], ['The Ember Ring has a cooldown of 120 seconds.']],
    ['half and its percentage', 'How much health does the Wailing Grasp take?', ['The Wailing Grasp takes half of the health.'], ['The Wailing Grasp takes 50% of the health.']],
    ['a row and another effect', flask, ['Item: Tide Flask; Health: 40'], ['The Tide Flask restores 15 health to every friend.']],
    ['two numbered notes', 'How do I use the Ember Ring?', ['Ember Ring practice note 4: keep the Ember Ring on.'], ['Ember Ring practice note 5: keep the Ember Ring on.']]
  ])('do not contradict each other: %s', (_name, question, left, right) => {
    expect(both(question, left, right)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it.each<[string, string, Said, Said]>([
    ['the text and a row', flask, ['The Tide Flask restores 45 health.'], ['Item: Tide Flask; Health: 40']],
    ['the same sentence twice in one section', flask, ['The Tide Flask restores 40 health.', 'Effect'], ['The Tide Flask restores 45 health.', 'Effect']],
    ['an overview and its details', 'How many lamp cores does the Spore Lift need?', ['The Spore Lift needs 4 lamp cores.', 'Overview'], ['The Spore Lift needs 7 lamp cores.', 'Details']],
    ['a field and the text', 'How much does the Amber Lamp cost?', ['Cost: 40 shells', 'Amber Lamp'], ['The Amber Lamp costs 60 shells.', 'Amber Lamp']],
    ['two durations', 'How long does the Ember Ring burn?', ['The Ember Ring burns for 20 seconds.'], ['The Ember Ring burns for 30 seconds.']],
    ['two units of another time', 'How long is the cooldown of the Ember Ring?', ['The Ember Ring has a cooldown of 2 minutes.'], ['The Ember Ring has a cooldown of 90 seconds.']],
    ['a question without capitals', 'how much health does the tide flask restore', ['The Tide Flask restores 40 health.', 'Stats'], ['The Tide Flask restores 45 health.', 'Description']],
    ['two rows of one table', cost, ['Item: Tide Flask; Pearls: 9', 'Prices'], ['Item: Tide Flask; Pearls: 14', 'Prices']],
    ['has and spans', 'How many stages does the North Relay have?', ['The North Relay has five stages.'], ['The North Relay spans seven stages.']],
    ['a price in two forms', cost, ['The Tide Flask costs 40 pearls.'], ['The price of the Tide Flask is 25 pearls.']]
  ])('contradict each other: %s', (_name, question, left, right) => {
    expect(both(question, left, right)).toEqual(['opposite', 'opposite', undefined, undefined]);
  });

  it.each<[string, string, Said, Said]>([
    ['a shop beside an overview', cost, ['The Tide Flask costs 40 pearls.', 'Shop'], ['The Tide Flask costs 25 pearls.', 'Overview']],
    ['one heading that says nothing known', flask, ['The Tide Flask restores 40 health.'], ['The Tide Flask restores 60 health.', 'Coral upgrade']]
  ])('can contradict each other, where only one of them stands under a heading of its own: %s', (_name, question, left, right) => {
    expect(both(question, left, right)).toEqual(['rules_out', 'rules_out', undefined, undefined]);
  });

  it.each<[string, string, Said, Said]>([
    ['a warning in another section', 'How do I enter the Sunken Vault?', ['Enter the Sunken Vault from the north side.', 'Way in'], ['Do not enter the Sunken Vault without a torch.', 'Warnings']],
    ['a denial for another case', 'Does the Ember Ring break stuns?', ['The Ember Ring breaks stuns.', 'Effect'], ['The Ember Ring does not break stuns.', 'Arena']]
  ])('limit each other where one denies what the other says: %s', (_name, question, left, right) => {
    expect(both(question, left, right)).toEqual(['limits', 'limits', undefined, undefined]);
  });

  it.each<[string, string, Said, Said]>([
    ['another thing is denied', 'How do I enter the Sunken Vault?', ['Enter the Sunken Vault from the north side.', 'Way in'], ['The Sunken Vault does not hold the brass key.', 'Loot']],
    ['another ring', 'Does the Ember Ring break stuns?', ['The Ember Ring breaks stuns.', 'Effect'], ['The Frost Ring does not break stuns.', 'Effect']]
  ])('do not limit each other: %s', (_name, question, left, right) => {
    expect(both(question, left, right)).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe('a sentence about another game', () => {
  it.each(['In Elden Ring, the flask restores 250 health.', 'But in the game Elden Ring, the flask restores 250 health.', "Elden Ring's flask restores 250 health.", 'Elden Ring: 250 health.', 'The flask of Elden Ring restores 250 health.',
    'The flask restores 250 health in Elden Ring.', 'The flask restores 250 health (Elden Ring).'
  ])('is recognised where the name says what the whole sentence is about: %s', text => {
    expect(gamingIsAboutOtherGame(text, 'Lanternfall')).toBe(true);
    expect(gamingIsAboutOtherGame(text, 'Elden Ring')).toBe(false);
  });

  it.each(['Unlike in Elden Ring, the flask restores 40 health.', 'As in Elden Ring, you hold the button.', 'Elden Ring players know this flask.', 'In Elden Ring it restores 250 health, here it restores 40.', 'In Elden Ring it restores 250 health and in Lanternfall 40.',
    'In Crystal Valley, the flask restores 250 health.', 'In Skyrim, the flask restores 250 health.', 'The flask restores 40 health.'
  ])('is none where the name only compares, or where nothing says that it is a game: %s', text => {
    expect(gamingIsAboutOtherGame(text, 'Lanternfall')).toBe(false);
  });

  it('is not seen in a short name for the asked game', () => {
    expect(gamingIsAboutOtherGame('In Path of Exile, the flask restores 40 health.', 'Path of Exile 2')).toBe(false);
    expect(gamingIsAboutOtherGame('In Path of Exile 2, the flask restores 40 health.', 'Path of Exile')).toBe(true);
  });

  it('can be about another edition than the requested one', () => {
    for (const text of ['In Bedrock Edition, the beacon reaches 70 blocks.', 'Bedrock Edition: 70 blocks.', 'The beacon reaches 70 blocks (Bedrock Edition only).', 'The beacon reaches 70 blocks in Bedrock Edition.']) {
      expect(gamingIsAboutOtherGame(text, 'Minecraft', 'Java')).toBe(true);
      expect(gamingIsAboutOtherGame(text, 'Minecraft', 'Bedrock')).toBe(false);
      expect(gamingIsAboutOtherGame(text, 'Minecraft')).toBe(false);
    }
    expect(gamingIsAboutOtherGame('In Bedrock Edition it reaches 70 blocks, and in Java Edition 50.', 'Minecraft', 'Java')).toBe(false);
    // The name of the edition alone is also a block.
    expect(gamingIsAboutOtherGame('Bedrock: the lowest layer.', 'Minecraft', 'Java')).toBe(false);
  });
});

describe('an amount that only an old page gives', () => {
  const old = { publishedAt: '2024-03-02' };
  const outdated = (question: string, pages: readonly Page[], now?: number) => { const { standing, at } = judge(question, pages, now); return standing.outdated(at('1.0'), question); };

  it.each<[string, Said]>([
    [flask, ['The Tide Flask restores 40 health.']],
    ['Does Wailing Grasp kill my Bone Hound?', ["Wailing Grasp sacrifices 100% of the Bone Hound's health."]],
    ['How long is the cooldown of the Ember Ring?', ['The Ember Ring has a cooldown of 20 seconds.']],
    ['What does the Ember Ring do?', ['The Ember Ring gives you 15% more damage.']],
    ['What does the Ember Ring do?', ['Item: Ember Ring; Damage: 15', 'Stats']],
    [cost, ['The Tide Flask costs 9 pearls.']],
    [cost, ['Item: Tide Flask; Pearls: 9', 'Prices']],
    ['How many lamp cores does the Spore Lift need?', ['The Spore Lift needs 4 lamp cores.']]
  ])('can have changed: %s %j', (question, said) => {
    expect(outdated(question, [[old, said]])).toBe(true);
  });

  it.each<[string, Said]>([
    ['Where can I buy the Tide Flask?', ['The smith at the harbor sells the Tide Flask for 9 pearls.']],
    ['Who keeps the Old Light?', ['Mira keeps the Old Light.']],
    ['How do I open the Brine Vault?', ['Turn the wheel 3 times and wait 20 seconds.']],
    ['How many levers are in the Brine Vault?', ['There are 3 levers in the Brine Vault.']],
    ['How many chapters does the story have?', ['The story has 12 chapters.']],
    ['What happened to Captain Orla?', ['Captain Orla came to the island in 1998 with 40 men.']],
    ['Does the Ember Ring break stuns?', ['The Ember Ring breaks stuns.']],
    ['What does the old map show?', ['The old map shows all of the island.']],
    ['How much did the Tide Flask cost in 2023?', ['The Tide Flask costs 9 pearls.']]
  ])('is not what a place, a name, a story, a way or a question about the past needs: %s %j', (question, said) => {
    expect(outdated(question, [[old, said]])).toBe(false);
  });

  it.each(['Last updated: 3 May 2019.', 'Last updated: 2019-05-03', 'Last updated: May 3, 2019', 'This guide was written on May 3rd, 2019.', 'These notes were checked in May 2019.', 'This list was written in 2019.'])('is as old as its page says: %s', words => {
    expect(outdated(flask, [[{}, ['The Tide Flask restores 40 health.'], [words]]])).toBe(true);
  });

  it.each(['The recipe was changed in May 2019.', 'Captain Orla wrote her list in 1998.', 'The harbor was built in 2019.'])('is not as old as something else on its page: %s', words => {
    expect(outdated(flask, [[{}, ['The Tide Flask restores 40 health.'], [words]]])).toBe(false);
  });

  it('counts as old by the words of its page, by its date, and never without either', () => {
    const said: Said = ['The Tide Flask restores 40 health.'];
    expect(outdated(flask, [[{}, said, ['These tips were written in March 2024.']]])).toBe(true);
    expect(outdated(flask, [[{ publishedAt: '2026-10-01' }, said, ['These tips were written in March 2024.']]])).toBe(true);
    expect(outdated(flask, [[{ freshnessMetadata: { sourceDates: { publishedAt: '2024-03-02T08:00:00Z' } } }, said]])).toBe(true);
    expect(outdated(flask, [[{ freshnessMetadata: { sourceDates: { publishedAt: '2024-03-02', sourceUpdatedAt: '2026-10-01' } } }, said]])).toBe(false);
    expect(outdated(flask, [[{}, said]])).toBe(false);
    expect(outdated(flask, [[{ publishedAt: '2026-01-10' }, said]])).toBe(false);
    // Without the time of the workflow, nothing is old.
    const { standing, at } = judge(flask, [[old, said]]);
    expect(standing.aged(at('1.0'))).toBe(true);
    const timeless = createGamingEvidenceStanding({ statements: [at('1.0')], records: [gamingPageRecord(old)], subject: gamingQuestionSubject(flask) });
    expect(timeless.outdated(at('1.0'), flask)).toBe(false);
  });

  it('still holds where a page that is not old gives it too, or an official index confirmed the page', () => {
    const said: Said = ['The Tide Flask restores 40 health.'];
    expect(outdated(flask, [[old, said], [{ publishedAt: '2026-10-01' }, ['Drink the Tide Flask to get 40 health back.']]])).toBe(false);
    expect(outdated(flask, [[old, said], [{ publishedAt: '2026-10-01' }, ['The Tide Flask is made of green glass.']]])).toBe(true);
    expect(outdated(flask, [[old, said], [{ publishedAt: '2024-05-01' }, ['Drink the Tide Flask to get 40 health back.']]])).toBe(true);
    expect(outdated(flask, [[{ ...old, freshnessMetadata: { currentVerification: { verifiedAt: '2026-12-28' } } }, said]])).toBe(false);
  });

  it('is no older than the last change that its page reports', () => {
    const said: Said = ['The Tide Flask restores 40 health.'];
    expect(outdated(flask, [[old, said, ['Since the July 2026 update the Ember Ring burns for 20 seconds.']]])).toBe(false);
    expect(outdated(flask, [[old, said, ['Since the July 2023 update the Ember Ring burns for 20 seconds.']]])).toBe(true);
    // Without a date of the page, its reports are all that shows its age.
    const since: Said = ['Since the January 2019 update the Tide Flask restores 40 health.'];
    expect(outdated(flask, [[{}, since]])).toBe(true);
    expect(outdated(flask, [[{}, since, ['Since the July 2026 update the Ember Ring burns for 20 seconds.']]])).toBe(false);
  });

  it('does not count what the page itself calls the past', () => {
    expect(outdated(flask, [[old, ['Before patch 1.2 the Tide Flask restored 40 health.']]])).toBe(false);
  });
});

describe('a part of a question', () => {
  it.each([flask, cost, 'Does Wailing Grasp kill my Bone Hound?', 'does the ring still heal me', 'What does the Ember Ring do?', 'whether the ring heals me', 'How long is the cooldown?', 'how much is it now', 'Can the hound survive it?',
    'How much did it cost before the update, and how much is it now?', 'What happens when the hound dies?'
  ])('asks how it is now: %s', part => {
    expect(gamingAsksForPresentState(part)).toBe(true);
  });

  it.each(['Where is the Brine Vault?', 'How do I open the Brine Vault?', 'Who sells the Tide Flask?', 'Can I enter the castle?', 'Is there a chest in the vault?', 'Which ring should I wear?', 'Did that change?',
    'How much did the Tide Flask cost before patch 1.4?', 'What happened to Captain Orla?', 'Tell me about the lighthouse.'
  ])('asks for something else: %s', part => {
    expect(gamingAsksForPresentState(part)).toBe(false);
  });
});

describe('a sentence after a statement', () => {
  const said = 'Wailing Grasp takes all of the health of the Bone Hound.';
  it.each(['So you have to summon a new one.', 'Therefore most players avoid it.', 'As a result, you stand alone.', 'Thus the fight gets harder.', 'That means you need a second hound.', 'This is why most players avoid it.', 'You have to summon a new hound afterwards.', 'Always keep a second hound ready.', 'Bring a second hound.', 'You should not use it in a fight.'
  ])('rests on it: %s', text => {
    expect(gamingFollowsFrom(said, text)).toBe(true);
  });

  it.each(['The hound barks when it is hungry.', 'It has a cooldown of 20 seconds.', 'It only works at night.', 'Mira sells the leash.', 'Open the northern gate.', 'You find the smith in the harbor.', 'Hold the button to use Wailing Grasp.', 'Turn the wheel 3 times.'
  ])('stands for itself or belongs to it as a limit: %s', text => {
    expect(gamingFollowsFrom(said, text)).toBe(false);
  });
});

describe('a statement about the past', () => {
  const fresh = { publishedAt: '2026-10-05' };
  const since = (question: string, pages: readonly Page[]) => { const { standing, at } = judge(question, pages); return standing.since(at('1.0'))?.text; };

  it('is followed by the latest page that gives another amount for the same case', () => {
    const was: Said = ['Before the July 2026 update the Tide Flask restored 40 health.'];
    expect(since(flask, [[fresh, was], [{ publishedAt: '2026-08-02' }, ['The Tide Flask restores 50 health.']], [fresh, ['The Tide Flask restores 60 health.']]])).toBe('The Tide Flask restores 60 health.');
    expect(since(flask, [[fresh, was], [fresh, ['The Tide Flask restores 40 health.']]])).toBeUndefined();
    expect(since(flask, [[fresh, was, ['Before the March 2025 update the Tide Flask restored 30 health.']]])).toBeUndefined();
    expect(since(flask, [[fresh, was], [fresh, ['The Tide Flask restores 90 health.', 'Hard mode']]])).toBeUndefined();
  });

  it('is only followed by a reported change where it names no amount', () => {
    const effect = 'Does the Ember Ring break stuns?';
    const was: Said = ['Before the July 2026 update the Ember Ring broke stuns.'];
    expect(since(effect, [[fresh, was, ['The Ember Ring lies in the harbor vault.']]])).toBeUndefined();
    expect(since(effect, [[fresh, was], [fresh, ['Since the July 2026 update the Ember Ring only slows.']]])).toBe('Since the July 2026 update the Ember Ring only slows.');
  });
});

describe('a page', () => {
  it('has the day of its last change before that of its publication, wherever the backend keeps them', () => {
    const dates = { publishedAt: '2020-01-01', sourceUpdatedAt: '2021-01-01' };
    const day = (...source: Parameters<typeof gamingPageRecord>) => gamingPageRecord(...source).day;
    expect(day({ publishedAt: '2019-01-01', freshnessMetadata: { ...dates, sourceDates: { publishedAt: '2022-01-01', sourceUpdatedAt: '2023-01-01T08:00:00Z' } } })).toBe('2023-01-01');
    expect(day({ publishedAt: '2019-01-01', freshnessMetadata: dates })).toBe('2021-01-01');
    expect(day({ publishedAt: '2019-01-01', freshnessMetadata: { publishedAt: '2020-01-01' } })).toBe('2020-01-01');
    expect(day({ publishedAt: '2019-01-01' })).toBe('2019-01-01');
    expect(day({ publishedAt: 'spring' })).toBeUndefined();
  });

  it('is about every platform where its metadata says so, and has the edition and release of its metadata', () => {
    expect(gamingPageRecord({ freshnessMetadata: { platforms: ['all'], edition: 'Java', patch: '1.4' }, patchVersion: '1.2' })).toMatchObject({ platforms: [], edition: 'Java', release: '1.4' });
    expect(gamingPageRecord({ edition: 'Bedrock', patchVersion: '1.2', freshnessMetadata: { platforms: ['PC'], edition: 'Java' } })).toMatchObject({ platforms: ['PC'], edition: 'Bedrock', release: '1.2' });
  });

  it('outranks another one only as an official page that is not older', () => {
    const outranks = (left: Page[0], right: Page[0]) => { const { standing, at } = judge(flask, [[left, ['The Tide Flask restores 40 health.']], [right, ['The Tide Flask restores 20 health.']]]); return standing.outranks(at('1.0'), at('2.0')); };
    const official = (publishedAt?: string) => ({ ...(publishedAt ? { publishedAt } : {}), freshnessMetadata: { authority: 'official' } });
    expect(outranks(official('2026-08-02'), { publishedAt: '2024-03-02' })).toBe(true);
    expect(outranks(official('2024-03-02'), { publishedAt: '2026-08-02' })).toBe(false);
    expect(outranks(official(), { publishedAt: '2024-03-02' })).toBe(false);
    expect(outranks(official('2026-08-02'), official('2024-03-02'))).toBe(false);
    expect(outranks({ publishedAt: '2026-08-02' }, { publishedAt: '2024-03-02' })).toBe(false);
  });

  it('names the case that it is about where the other page is about another one', () => {
    const name = (left: Page[0], right: Page[0]) => { const { standing, at } = judge(flask, [[left, ['The Tide Flask restores 40 health.']], [right, ['The Tide Flask restores 20 health.']]]); return standing.caseName(at('1.0'), at('2.0')); };
    expect(name({ freshnessMetadata: { platforms: ['PC'] } }, { freshnessMetadata: { platforms: ['PlayStation 5'] } })).toBe('PC');
    expect(name({ edition: 'Java' }, { edition: 'Bedrock' })).toBe('Java edition');
    expect(name({ freshnessMetadata: { patch: '1.2' } }, { freshnessMetadata: { patch: '1.4' } })).toBe('version 1.2');
    expect(name({ freshnessMetadata: { platforms: ['PC'] } }, { freshnessMetadata: { platforms: ['PC'] } })).toBeUndefined();
    expect(name({ freshnessMetadata: { platforms: ['PC'] } }, {})).toBeUndefined();
  });
});

describe('a passage as a reason for advice', () => {
  const change: Page = [{ publishedAt: '2026-08-02' }, ['Since the July 15, 2026 update the Tide Flask restores 20 health.']];
  const passage = (pages: Page[]) => { const { standing, at } = judge(flask, pages); return standing.passage([at('1.0')]); };
  const said: Said = ['The Tide Flask restores 40 health.'];

  it('is worth no more than its weakest statement', () => {
    expect(passage([[{ publishedAt: '2026-01-10' }, said]])).toBe('usable');
    expect(passage([[{ publishedAt: '2024-03-02' }, said]])).toBe('dated');
    expect(passage([[{ publishedAt: '2024-03-02' }, ['The Tide Flask is made of green glass.']]])).toBe('usable');
    expect(passage([[{ publishedAt: '2024-03-02' }, said], [{ publishedAt: '2026-08-02' }, ['The Tide Flask restores 20 health.']]])).toBe('contested');
    expect(passage([[{ publishedAt: '2024-03-02' }, said], change])).toBe('superseded');
    expect(passage([change, [{ publishedAt: '2024-03-02' }, said]])).toBe('usable');
  });
});
