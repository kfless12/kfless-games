import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { NO_PICK, pickAnnouncement, type PickMark } from './draft-announce';

const pick = (pickNumber: number, playerId = `player-${pickNumber}`): PickMark => ({
  pickNumber,
  playerId: pickNumber === 0 ? null : playerId,
});

/** Feeds a board the latest pick each of a series of polls would bring it. */
function watch(openedAt: PickMark, polls: PickMark[]): string[] {
  let seen = openedAt;
  const announced: string[] = [];
  for (const latest of polls) {
    const next = pickAnnouncement(seen, latest);
    if (next.announce) announced.push(`${latest.pickNumber}:${latest.playerId}`);
    seen = next.seen;
  }
  return announced;
}

describe('pickAnnouncement', () => {
  it('says nothing about picks that were already in when the board opened', () => {
    assert.deepEqual(watch(pick(5), [pick(5), pick(5), pick(5)]), []);
    assert.deepEqual(watch(NO_PICK, [NO_PICK, pick(0)]), []);
  });

  it('announces each new pick once', () => {
    assert.deepEqual(
      watch(NO_PICK, [NO_PICK, pick(1), pick(1), pick(2), pick(2), pick(2), pick(3)]),
      ['1:player-1', '2:player-2', '3:player-3'],
    );
  });

  it('announces only the latest when several landed between polls', () => {
    assert.deepEqual(watch(pick(2), [pick(5)]), ['5:player-5']);
  });

  it('does not announce an undo', () => {
    assert.deepEqual(watch(pick(4), [pick(3)]), []);
  });

  it('announces the pick that replaces an undone one, though the number repeats', () => {
    // Pick 4 is made, undone a poll later, and made again with somebody else.
    assert.deepEqual(watch(pick(3), [pick(4, 'first'), pick(3), pick(4, 'second')]), [
      '4:first',
      '4:second',
    ]);
  });

  it('announces a replacement even when the undo and the re-pick fall between two polls', () => {
    // The board never sees the count go down: pick 4 was one player, now it is another.
    assert.deepEqual(watch(pick(3), [pick(4, 'mis-tap'), pick(4, 'intended')]), [
      '4:mis-tap',
      '4:intended',
    ]);
    // …including on a board that opened after the mis-tap.
    assert.deepEqual(watch(pick(4, 'mis-tap'), [pick(4, 'intended')]), ['4:intended']);
  });

  it('announces the last pick like any other', () => {
    assert.deepEqual(watch(pick(12), [pick(13), pick(13)]), ['13:player-13']);
  });
});
