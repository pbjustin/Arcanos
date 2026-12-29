import { gamingLexicalTokens } from './gamingRetrievalPolicy.js';

const UNIT = '(part|chapter|section|volume|act|episode|page|phase|stage|half)';
const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth'];
const PLACE_IN_SERIES = new RegExp(`\\b(?:${UNIT}\\s+(\\d{1,3}|[ivx]{1,5}|${NUMBERS.join('|')})|(${ORDINALS.join('|')})\\s+${UNIT})\\b`, 'iu');
const ROMAN: Readonly<Record<string, number>> = { i: 1, v: 5, x: 10 };
const readRoman = (value: string) => [...value].reduce((sum, letter, at) => sum + (ROMAN[letter] < (ROMAN[value[at + 1]] ?? 0) ? -ROMAN[letter] : ROMAN[letter]), 0);

/** The place that a title gives its page among others, such as part 2 of a walkthrough. The rest of the title names the series. */
function placeInSeries(title: string): { series: string; place: number } | undefined {
  const match = PLACE_IN_SERIES.exec(title);
  if (!match) return;
  const value = (match[2] ?? match[3]).toLowerCase();
  const place = /^\d/u.test(value) ? Number(value) : [NUMBERS, ORDINALS].flatMap(list => list.includes(value) ? [list.indexOf(value) + 1] : [])[0] ?? readRoman(value);
  return { series: gamingLexicalTokens(title.replace(match[0], match[1] ?? match[4])).join(' '), place };
}

/** Order pages as they were named, but pages of one series by their own place in it. A model can name the second part first. */
export function orderGamingSeries<Page>(pages: readonly Page[], titleOf: (page: Page) => string): Page[] {
  const places = new Map(pages.map(page => [page, placeInSeries(titleOf(page))]));
  const ordered = [...pages];
  for (const series of new Set([...places.values()].flatMap(place => place ? [place.series] : []))) {
    const slots = ordered.flatMap((page, index) => places.get(page)?.series === series ? [index] : []);
    const own = slots.map(index => ordered[index]).sort((left, right) => places.get(left)!.place - places.get(right)!.place);
    slots.forEach((slot, index) => { ordered[slot] = own[index]; });
  }
  return ordered;
}

/** Whether pages follow each other by their own titles. */
export function isGamingSeries(titles: readonly string[]): boolean {
  const places = titles.map(placeInSeries);
  return places.every((place, index) => place !== undefined && (index === 0 || place.series === places[0]?.series));
}
