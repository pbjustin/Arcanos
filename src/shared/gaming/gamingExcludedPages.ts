import { gamingSaysMore, type GamingAskedPart } from './gamingAnswerFit.js';

/**
 * A submitted page that the answer does not rest on. What it says is compared with the answer, and it is never shown, quoted or given
 * to a model: a page that nobody could tie to the game proves nothing. But it can show that a point is still open.
 */
export interface GamingExcludedPage {
  url: string;
  /** The first reason code of its refusal. */
  reason: string;
  title?: string;
  /** Nothing where the page could not be read. */
  sentences?: readonly string[];
}

/** The page is about another game, edition, platform, region or release than the asked one. What it says there leaves nothing open here. */
const ELSEWHERE: ReadonlySet<string> = new Set(['GAME_MISMATCH', 'EDITION_CONFLICT', 'PLATFORM_MISMATCH', 'REGION_MISMATCH', 'PATCH_MISMATCH', 'NOT_YET_EFFECTIVE', 'NO_LONGER_EFFECTIVE', 'DUPLICATE_URL']);
const UNCONFIRMED: ReadonlySet<string> = new Set(['GAME_IDENTITY_UNVERIFIED', 'EDITION_UNVERIFIED', 'EDITION_REQUIRED']);

/** Which parts of a question stay open because of excluded pages, what the answer says about that, and what it says about the other ones. */
export function reviewGamingExcludedPages(pages: readonly GamingExcludedPage[], parts: ReadonlyArray<{ asked: GamingAskedPart; name: string; isCovered: boolean }>, printed: string): { open: number[]; opening: string[]; notices: string[]; unread: string[] } {
  const others = pages.filter(({ reason }) => !ELSEWHERE.has(reason));
  const read = others.filter(({ sentences }) => sentences?.length);
  const saysMore = (page: GamingExcludedPage, index: number) => parts[index].isCovered && gamingSaysMore(parts[index].asked, { title: page.title ?? '', sentences: page.sentences! }, printed);
  const open = parts.flatMap((_part, index) => read.some(page => saysMore(page, index)) ? [index] : []);
  const speaking = read.filter(page => open.some(index => saysMore(page, index)));
  const silent = read.filter(page => !speaking.includes(page) && UNCONFIRMED.has(page.reason));
  const unread = others.filter(({ sentences }) => !sentences?.length);
  const about = (group: readonly GamingExcludedPage[]) => { const isOne = group.length === 1;
    return (isOne ? 'Another submitted page was not used, because ' : 'Other submitted pages were not used, because ') + (group.every(({ reason }) => UNCONFIRMED.has(reason))
      ? 'ARCANOS could not confirm that ' + (isOne ? 'it is' : 'they are') + ' about this game and edition.' : 'ARCANOS could not confirm that ' + (isOne ? 'it applies' : 'they apply') + ' here.'); };
  return { open,
    opening: speaking.length ? [about(speaking) + (speaking.length === 1 ? ' It says' : ' They say') + ' something that is not in this answer, so ' + (parts.length === 1 ? 'this stays open.' : 'this part of your question stays open: ' + open.map(index => parts[index].name).join('; ') + '.')] : [],
    notices: [...(silent.length ? [about(silent) + (silent.length === 1 ? ' It says' : ' They say') + ' nothing else on your question.'] : [])],
    // No page of these can be judged. The response names them beside the answer.
    unread: [...(unread.length ? [unread.length === 1 ? 'Another submitted page could not be read. This answer does not take it into account.' : 'Other submitted pages could not be read. This answer does not take them into account.'] : [])] };
}
