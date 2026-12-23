import { describe, expect, it } from '@jest/globals';
import { quotesEvidenceLines } from '../src/shared/evidence/semanticEvidence.js';
import type { SemanticEvidenceInventory } from '../src/shared/evidence/semanticReading.js';

const first = { id: 'e1', source: 1, passage: 0, text: 'The workshop opens at sunrise.' };
const second = { id: 'e2', source: 1, passage: 0, text: 'Only members can enter.' };
const unrelated = { id: 'e3', source: 1, passage: 0, text: 'The plaza closes at sunset.' };
const nextPassage = { id: 'e4', source: 1, passage: 1, text: 'Visitors enter from the north gate.' };
const nextSource = { id: 'e5', source: 2, passage: 2, text: 'Miners approach from the west gate.' };
const inventory: SemanticEvidenceInventory = {
  lines: [first, second, unrelated, nextPassage, nextSource],
  sources: [],
  passages: []
};

describe('verbatim semantic proof across evidence line boundaries', () => {
  it('binds a fact and its restriction from consecutive cited lines of one passage', () => {
    expect(quotesEvidenceLines(inventory, [second, first], 'opens at sunrise. Only members can enter')).toBe(true);
    expect(quotesEvidenceLines(inventory, [first, second], 'the workshop … members can enter')).toBe(false);
  });

  it('requires every crossed line to be referenced and keeps ordered passage boundaries', () => {
    expect(quotesEvidenceLines(inventory, [first], 'opens at sunrise. Only members can enter')).toBe(false);
    expect(quotesEvidenceLines(inventory, [first, unrelated], 'workshop … plaza closes')).toBe(false);
    expect(quotesEvidenceLines(inventory, [second, first], 'members can enter … opens at sunrise')).toBe(false);
    expect(quotesEvidenceLines(inventory, [unrelated, nextPassage], 'closes at sunset. Visitors enter')).toBe(false);
    expect(quotesEvidenceLines(inventory, [nextPassage, nextSource], 'north gate. Miners approach')).toBe(false);
    expect(quotesEvidenceLines(inventory, [first, second], 'opens at noon. Only members can enter')).toBe(false);
  });

  it('preserves punctuation that separates an answer from the next sentence', () => {
    const refusal = { id: 'e1', source: 1, passage: 0, text: 'No.' };
    const permission = { id: 'e2', source: 1, passage: 0, text: 'Entries are permitted after dawn.' };
    const lines = [refusal, permission];
    const passage = { ...inventory, lines };
    expect(quotesEvidenceLines(passage, lines, 'No. Entries are permitted after dawn')).toBe(true);
    expect(quotesEvidenceLines(passage, lines, 'No entries are permitted after dawn')).toBe(false);
  });
});
