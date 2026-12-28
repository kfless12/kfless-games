import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { pickAnnouncement } from './draft-announce';

/** Feeds a board the pick counts a series of polls would bring it. */
function watch(openedAt: number, polls: number[]): number[] {
  let seen = openedAt;
  const announced: number[] = [];
  for (const latest of polls) {
    const next = pickAnnouncement(seen, latest);
    if (next.announce) announced.push(latest);
    seen = next.seen;
  }
  return announced;
}

describe('pickAnnouncement', () => {
  it('says nothing about picks that were already in when the board opened', () => {
    assert.deepEqual(watch(5, [5, 5, 5]), []);
    assert.deepEqual(watch(0, [0]), []);
  });

  it('announces each new pick once', () => {
    assert.deepEqual(watch(0, [0, 1, 1, 2, 2, 2, 3]), [1, 2, 3]);
  });

  it('announces only the latest when several landed between polls', () => {
    assert.deepEqual(watch(2, [5]), [5]);
  });

  it('does not announce an undo', () => {
    assert.deepEqual(watch(4, [3]), []);
  });

  it('announces the pick that replaces an undone one, though the number repeats', () => {
    // Pick 4 is made, undone, and made again with somebody else.
    assert.deepEqual(watch(3, [4, 3, 4]), [4, 4]);
  });

  it('announces the last pick like any other', () => {
    assert.deepEqual(watch(12, [13, 13]), [13]);
  });
});
