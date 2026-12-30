import assert from 'node:assert/strict';
import { describe, it } from '@jest/globals';
import { prepareGamingClearReview, type GamingClearComparison } from '../src/shared/gaming/gamingClearAdvisor.js';

// Synthetic, already-scoped records. A scripted reviewer exercises the consultation,
// without looking up live mechanics or giving these records any source authority.
function necromancer(): GamingClearComparison {
  return {
    game: 'Guild Wars 2',
    question: 'I boosted a minion Necromancer. I want to get out of stuns. Which utility would help?',
    priorityId: 'escape',
    options: [
      { id: 'a', name: 'Blood Is Power', availability: 'available',
        benefits: [{ goalId: 'damage', benefit: 'condition damage', recordId: 'skill:1' }] },
      { id: 'b', name: 'Spectral Walk', availability: 'available',
        benefits: [{ goalId: 'escape', benefit: 'breaking a stun', recordId: 'skill:2' }] }
    ]
  };
}

describe('Gaming CLEAR independent consultation', () => {
  it('asks the frontend to weigh an alternative without turning it into a correction', () => {
    const review = prepareGamingClearReview(necromancer());
    const feedback = review.compare('a', { choiceId: 'b' });
    assert.deepEqual(feedback, {
      action: 'reconsider', choiceId: 'b', recordId: 'skill:2', tradeOffRecordId: 'skill:1',
      question: 'For breaking a stun, would Spectral Walk be a better fit than Blood Is Power? What would that mean for condition damage?'
    });
  });

  it('keeps the draft out of the review and lets the same judgment agree with a different draft', () => {
    const input = { ...necromancer(), frontendDraft: 'Always use a', secret: 'private' };
    const review = prepareGamingClearReview(input);
    assert.equal(review.data, prepareGamingClearReview(necromancer()).data);
    assert.equal(review.compare('b', { choiceId: 'b' }).action, 'keep');
    assert.equal(review.compare('a', { choiceId: 'b' }).action, 'reconsider');
  });

  it('respects a different priority and does not equate agreement with support', () => {
    const review = prepareGamingClearReview({ ...necromancer(), priorityId: 'damage',
      question: 'Which utility adds offensive pressure?' });
    assert.equal(review.compare('a', { choiceId: 'a' }).action, 'keep');
    assert.equal(review.compare('b', { choiceId: 'b' }).action, 'verify');
  });

  it('asks about the goal instead of guessing it from a boost or an earlier proposal', () => {
    const review = prepareGamingClearReview({ ...necromancer(), question: 'I just boosted. Which utility?', priorityId: null });
    assert.equal(review.compare('a', { choiceId: null }).action, 'clarify');
    assert.equal(review.compare('a', { choiceId: 'b' }).action, 'clarify');
  });

  it('cannot endorse an Arena shield when the applicable record excludes it or leaves its use open', () => {
    for (const availability of ['excluded', 'unresolved'] as const) {
      const review = prepareGamingClearReview({
        game: 'Lanternfall', question: 'Which shield helps me survive the Arena?', priorityId: 'defense',
        options: [{ id: 'ward', name: 'Tower Ward', availability,
          benefits: [{ goalId: 'defense', benefit: 'blocking hits', recordId: 'ward:1' }] }]
      });
      assert.equal(review.compare('ward', { choiceId: 'ward' }).action, 'verify');
    }
  });

  it('asks for a tie-breaker when both supported choices already serve the primary goal', () => {
    const input = necromancer();
    input.options[0].benefits = [{ goalId: 'escape', benefit: 'another escape', recordId: 'other:3' }];
    const review = prepareGamingClearReview(input);
    assert.equal(review.compare('a', { choiceId: 'b' }).action, 'clarify');
    assert.equal(review.compare('b', { choiceId: 'a' }).action, 'clarify');
  });

  it('does not let an unlinked benefit erase a supported trade-off', () => {
    const input = necromancer();
    input.options[1].benefits = [...input.options[1].benefits, { goalId: 'damage', benefit: 'damage', recordId: ' ' }];
    const result = prepareGamingClearReview(input).compare('a', { choiceId: 'b' });
    assert.ok(result.action === 'reconsider');
    assert.equal(result.tradeOffRecordId, 'skill:1');
  });

  it('preserves a missing evidence link as a gap even if both sides picked the same option', () => {
    const input = necromancer();
    input.options[1].benefits[0].recordId = '';
    assert.equal(prepareGamingClearReview(input).compare('b', { choiceId: 'b' }).action, 'verify');
  });

  it('withholds foreign references, model prose, extra authority fields and abstentions', () => {
    const review = prepareGamingClearReview(necromancer());
    for (const reply of [null, [], { choiceId: null }, { choiceId: 'foreign' }, { choiceId: 'b', verified: true },
      { choiceId: 'b', reason: 'Player completed the campaign.' }, { choiceId: 'b', recordId: 'skill:1' }]) {
      const result = review.compare('a', reply);
      assert.equal(result.action, 'verify');
      assert.deepEqual(Object.keys(result).sort(), ['action', 'question']);
    }
    assert.equal(review.compare('foreign', { choiceId: 'b' }).action, 'verify');
  });

  it('rejects duplicate IDs and binds the review to a snapshot of its inputs', () => {
    const input = necromancer();
    const review = prepareGamingClearReview(input);
    input.options[1].id = 'a';
    input.options[1].benefits[0].recordId = 'swapped';
    assert.throws(() => prepareGamingClearReview(input), /Invalid Gaming CLEAR options/u);
    const result = review.compare('a', { choiceId: 'b' });
    assert.ok(result.action === 'reconsider');
    assert.equal(result.recordId, 'skill:2');
  });
});
