import { describe, expect, it } from '@jest/globals';
import { capSegments, holdsWordSequence, segmentSemanticText, semanticWords } from '../src/shared/evidence/semanticText.js';

const texts = (text: string) => segmentSemanticText(text).map(segment => segment.text);

describe('semantic statement segmentation', () => {
  it('splits prose at sentence-final punctuation and keeps offsets into the input', () => {
    const text = '  Open the vent.  Wait for the hiss to stop! Is the lens seated? Then pull the handle. ';
    const segments = segmentSemanticText(text);
    expect(segments.map(segment => segment.text)).toEqual(
      ['Open the vent.', 'Wait for the hiss to stop!', 'Is the lens seated?', 'Then pull the handle.']);
    for (const segment of segments) expect(text.slice(segment.start, segment.end)).toBe(segment.text);
    expect(texts('He said "stop." Then he left. (See below.) Next part.')).toEqual(
      ['He said "stop."', 'Then he left.', '(See below.)', 'Next part.']);
    expect(texts('\u6249\u3092\u958b\u3051\u308b\u3002\u6b21\u306b\u9589\u3081\u308b\u3002')).toEqual(
      ['\u6249\u3092\u958b\u3051\u308b\u3002', '\u6b21\u306b\u9589\u3081\u308b\u3002']);
    expect(texts('Open the vent.\r\nThen leave.\r\n')).toEqual(['Open the vent.', 'Then leave.']);
    expect(texts(' \n\t ')).toEqual([]);
  });

  it('does not end a sentence at an abbreviation, an initial, a decimal or a version', () => {
    expect(texts('Use a key, e.g. The brass one. Ask Dr. Vale for the spare. Then leave.')).toEqual(
      ['Use a key, e.g. The brass one.', 'Ask Dr. Vale for the spare.', 'Then leave.']);
    expect(texts('J. R. Vale wrote the manual. It is short.')).toEqual(['J. R. Vale wrote the manual.', 'It is short.']);
    expect(texts('Version 2.5 is out. Use 1.5 litres. Release 7.3.1 Changed the valve.')).toEqual(
      ['Version 2.5 is out.', 'Use 1.5 litres.', 'Release 7.3.1 Changed the valve.']);
  });

  it('keeps each list item whole, with its marker', () => {
    expect(texts('1. Open the vent.\n2. Fit the lens.\n- Check the seal\n* Close the door\na. First option. Then the next.')).toEqual(
      ['1. Open the vent.', '2. Fit the lens.', '- Check the seal', '* Close the door', 'a. First option.', 'Then the next.']);
    expect(texts('Open the vent. 2. Fit the lens. 3. Close the door.')).toEqual(
      ['Open the vent.', '2. Fit the lens.', '3. Close the door.']);
  });

  it('joins a heading, a lead-in and a fragment without letters to the statement beside it', () => {
    expect(texts('## Steps\nOpen the vent.\n**Rewards**\nA coin.\n**Note:** keep it dry.')).toEqual(
      ['## Steps\nOpen the vent.', '**Rewards**\nA coin.', '**Note:** keep it dry.']);
    expect(texts('You need:\n- a key\n- a rope')).toEqual(['You need:\n- a key', '- a rope']);
    expect(texts('**Tools:**\nA wrench.\nSteps:\nOpen the vent.')).toEqual(['**Tools:**\nA wrench.', 'Steps:\nOpen the vent.']);
    expect(texts('# Title\n## Section\nOpen the vent.')).toEqual(['# Title\n## Section\nOpen the vent.']);
    // Nothing follows a closing heading, so it joins the statement before it.
    expect(texts('Open the vent.\n## Afterwards')).toEqual(['Open the vent.\n## Afterwards']);
    expect(texts('## Alone')).toEqual(['## Alone']);
    expect(texts('Open the vent.\n---\nThen leave.\n42')).toEqual(['Open the vent.', '---\nThen leave.\n42']);
  });

  it('accounts for every character that is not white space, in order', () => {
    for (const text of [
      'Open the vent. Wait! Is the lens seated? Then pull the handle.',
      '## Steps\n1. Open the vent.\n2. Fit the lens.\n\nYou need:\n- a key\n- a rope\n---\n42\n## Afterwards',
      'Use a key, e.g. The brass one. Ask Dr. Vale for it. Then go. Next step.',
      'no capital. after the stop. so nothing splits',
      '...\nA\n!!!'
    ]) {
      const segments = segmentSemanticText(text);
      expect(segments.map(segment => segment.text).join('').replace(/\s+/gu, '')).toBe(text.replace(/\s+/gu, ''));
      segments.forEach((segment, index) => {
        expect(text.slice(segment.start, segment.end)).toBe(segment.text);
        expect(segment.start).toBeGreaterThanOrEqual(index ? segments[index - 1].end : 0);
      });
    }
  });
});

describe('joining segments to a limit', () => {
  const join = (left: { owner: number; text: string }, right: { owner: number; text: string }) => ({ owner: left.owner, text: left.text + '|' + right.text });
  const owned = (...rows: Array<[number, string]>) => rows.map(([owner, text]) => ({ owner, text }));

  it('joins the shortest neighbours of one owner first, until the count fits', () => {
    const rows = owned([1, 'aaaa'], [1, 'b'], [1, 'c'], [1, 'dddd'], [2, 'e'], [2, 'f']);
    expect(capSegments(rows, 6, join)).toEqual(rows);
    expect(capSegments(rows, 5, join)?.map(row => row.text)).toEqual(['aaaa', 'b|c', 'dddd', 'e', 'f']);
    expect(capSegments(rows, 4, join)?.map(row => row.text)).toEqual(['aaaa', 'b|c', 'dddd', 'e|f']);
    expect(capSegments(rows, 2, join)?.map(row => [row.owner, row.text])).toEqual([[1, 'aaaa|b|c|dddd'], [2, 'e|f']]);
    // The input is left as it was.
    expect(rows).toHaveLength(6);
  });

  it('never joins across owners, and reports that the limit cannot be met', () => {
    expect(capSegments(owned([1, 'a'], [2, 'b'], [3, 'c']), 2, join)).toBeUndefined();
    expect(capSegments(owned([1, 'a'], [2, 'b'], [1, 'c']), 2, join)).toBeUndefined();
  });
});

describe('words compared one by one', () => {
  it('folds case, width and punctuation, and nothing else', () => {
    expect(semanticWords('  Hold the "RED" button -- 4x! \uFF28\uFF4F\uFF57\u2026')).toEqual(['hold', 'the', 'red', 'button', '4x', 'how']);
    expect(semanticWords('?! ...')).toEqual([]);
    expect(semanticWords('don\u2019t')).toEqual(['don', 't']);
  });

  it('finds a run of words only where it stands together and in order', () => {
    const whole = semanticWords('Hold the red button until the red dial clears.');
    for (const part of ['hold', 'red button', 'the RED dial', 'dial clears', 'hold the red button until the red dial clears']) {
      expect([part, holdsWordSequence(whole, semanticWords(part))]).toEqual([part, true]);
    }
    for (const part of ['button red', 'red clears', 'hold button', 'dials', 'clears hold', 'Hold the red button until the red dial clears today', '']) {
      expect([part, holdsWordSequence(whole, semanticWords(part))]).toEqual([part, false]);
    }
  });
});
