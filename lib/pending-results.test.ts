import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  isRetryable,
  isStillQueued,
  markAttempted,
  markSentAttempted,
  MAX_PENDING,
  nextDue,
  parsePending,
  type PendingResult,
  removePending,
  retryDelayMs,
  serializePending,
  settleSent,
  upsertPending,
} from './pending-results';

function pending(overrides: Partial<PendingResult> = {}): PendingResult {
  return {
    matchId: 'match-1',
    winnerEntryId: 'entry-1',
    scores: { 'entry-1': 10, 'entry-2': 6 },
    queuedAt: 1_000,
    attempts: 0,
    ...overrides,
  };
}

describe('retryDelayMs', () => {
  it('does not wait before the first attempt', () => {
    assert.equal(retryDelayMs(0), 0);
  });

  it('backs off 2s, 4s, 8s, 16s', () => {
    assert.equal(retryDelayMs(1), 2_000);
    assert.equal(retryDelayMs(2), 4_000);
    assert.equal(retryDelayMs(3), 8_000);
    assert.equal(retryDelayMs(4), 16_000);
  });

  // Somebody is stood at the table waiting to see it land, so a long backoff
  // reads as broken.
  it('caps at 30 seconds however many attempts', () => {
    for (const attempts of [5, 6, 10, 100]) {
      assert.equal(retryDelayMs(attempts), 30_000, `${attempts} attempts`);
    }
  });
});

describe('upsertPending', () => {
  it('adds an entry', () => {
    assert.deepEqual(upsertPending([], pending()).map((p) => p.matchId), ['match-1']);
  });

  // Two queued results for one match would make the outcome depend on which
  // request happened to arrive last.
  it('replaces rather than queueing a second result for the same match', () => {
    const first = pending({ winnerEntryId: 'entry-1' });
    const second = pending({ winnerEntryId: 'entry-2', queuedAt: 2_000 });
    const list = upsertPending(upsertPending([], first), second);

    assert.equal(list.length, 1);
    assert.equal(list[0].winnerEntryId, 'entry-2', 'the newest answer wins');
  });

  it('keeps entries for different matches', () => {
    const list = upsertPending(
      upsertPending([], pending({ matchId: 'a' })),
      pending({ matchId: 'b' }),
    );
    assert.deepEqual(list.map((p) => p.matchId), ['a', 'b']);
  });

  it('holds a whole game\'s worth without dropping anything', () => {
    let list: PendingResult[] = [];
    for (let i = 0; i < 15; i += 1) {
      list = upsertPending(list, pending({ matchId: `m${i}` }));
    }
    assert.equal(list.length, 15);
  });

  it('caps the list rather than growing without limit', () => {
    let list: PendingResult[] = [];
    for (let i = 0; i < MAX_PENDING + 10; i += 1) {
      list = upsertPending(list, pending({ matchId: `m${i}` }));
    }
    assert.equal(list.length, MAX_PENDING);
    // The oldest are the ones dropped, so the newest submissions survive.
    assert.equal(list.at(-1)!.matchId, `m${MAX_PENDING + 9}`);
  });
});

describe('removePending and markAttempted', () => {
  it('removes only the named match', () => {
    const list = [pending({ matchId: 'a' }), pending({ matchId: 'b' })];
    assert.deepEqual(removePending(list, 'a').map((p) => p.matchId), ['b']);
  });

  it('is a no-op for a match that is not queued', () => {
    const list = [pending({ matchId: 'a' })];
    assert.deepEqual(removePending(list, 'zzz'), list);
  });

  it('counts an attempt and records the reason', () => {
    const list = markAttempted([pending({ matchId: 'a' })], 'a', 'offline', 9_000);
    assert.equal(list[0].attempts, 1);
    assert.equal(list[0].lastError, 'offline');
  });

  it('stamps the attempt, so the next wait can start from it', () => {
    const list = markAttempted([pending({ matchId: 'a', queuedAt: 1_000 })], 'a', 'offline', 9_000);
    assert.equal(list[0].lastAttemptAt, 9_000);
    assert.equal(list[0].queuedAt, 1_000, 'when it was first queued does not move');
  });

  it('leaves other entries untouched', () => {
    const list = markAttempted(
      [pending({ matchId: 'a' }), pending({ matchId: 'b' })],
      'a',
      'boom',
      9_000,
    );
    assert.equal(list[1].attempts, 0);
    assert.equal(list[1].lastError, undefined);
    assert.equal(list[1].lastAttemptAt, undefined);
  });
});

/*
 * A send takes as long as the network takes, and the person can save again
 * before it comes back. The reply to the first send must not clear the second
 * one off the queue — it did, by removing on match id, and the correction was
 * lost without a word.
 */
describe('a result re-saved while the first one is still being sent', () => {
  const first = pending({ matchId: 'm', winnerEntryId: 'A', queuedAt: 1_000 });
  const second = pending({ matchId: 'm', winnerEntryId: 'B', queuedAt: 5_000 });

  it('replaces the queued entry, so only the newer one is waiting', () => {
    const list = upsertPending([first], second);
    assert.deepEqual(list.map((item) => item.winnerEntryId), ['B']);
  });

  it('knows the first send is no longer the one queued', () => {
    const list = upsertPending([first], second);
    assert.equal(isStillQueued(list, first), false);
    assert.equal(isStillQueued(list, second), true);
  });

  it('does not take the newer entry off the queue when the old send lands', () => {
    const list = upsertPending([first], second);
    const after = settleSent(list, first);
    assert.deepEqual(
      after.map((item) => item.winnerEntryId),
      ['B'],
      'the correction is still waiting to be sent',
    );
  });

  it('does take an entry off once it is the one that landed', () => {
    const list = upsertPending([first], second);
    assert.deepEqual(settleSent(list, second), []);
  });

  it('leaves other matches alone', () => {
    const other = pending({ matchId: 'other', queuedAt: 1_000 });
    assert.deepEqual(settleSent([other, first], first), [other]);
  });

  it('does not charge the old send\'s failure to the newer entry', () => {
    const list = upsertPending([first], second);
    const after = markSentAttempted(list, first, 'offline', 9_000);
    assert.equal(after[0].attempts, 0, 'the newer entry has not been tried yet');
    assert.equal(after[0].lastAttemptAt, undefined);
  });

  it('does charge a failure to the entry that was actually sent', () => {
    const after = markSentAttempted([second], second, 'offline', 9_000);
    assert.equal(after[0].attempts, 1);
    assert.equal(after[0].lastAttemptAt, 9_000);
    assert.equal(after[0].lastError, 'offline');
  });
});

describe('nextDue', () => {
  it('returns a brand new entry immediately', () => {
    assert.equal(nextDue([pending({ queuedAt: 1_000, attempts: 0 })], 1_000)?.matchId, 'match-1');
  });

  it('waits out the backoff before retrying', () => {
    const list = [pending({ queuedAt: 1_000, attempts: 1 })];
    assert.equal(nextDue(list, 2_500), null, 'not yet');
    assert.notEqual(nextDue(list, 3_000), null, 'due at +2s');
  });

  /*
   * The wait used to be measured from queuedAt. That is the same thing for the
   * first retry and wrong for every one after it: once a result had been
   * pending longer than the 30s cap it was "due" on every one-second tick, so a
   * dead connection was hammered once a second while the badge said "retrying
   * every 30s".
   */
  it('measures the wait from the last attempt, not from when it was queued', () => {
    // Queued at 1s, failed six times, most recently at 100s.
    const list = [pending({ queuedAt: 1_000, attempts: 6, lastAttemptAt: 100_000 })];

    assert.equal(nextDue(list, 101_000), null, 'one second after a failure is not thirty');
    assert.equal(nextDue(list, 129_999), null, 'still inside the 30s cap');
    assert.notEqual(nextDue(list, 130_000), null, 'due 30s after the last attempt');
  });

  it('spaces a run of failures 2s, 4s, 8s, 16s, then 30s apart', () => {
    let list = [pending({ queuedAt: 0 })];
    let now = 0;
    const gaps: number[] = [];

    for (let failure = 0; failure < 7; failure += 1) {
      // Walk forward a second at a time until the entry comes due, as the timer does.
      const from = now;
      while (nextDue(list, now) === null) now += 1_000;
      gaps.push(now - from);
      list = markAttempted(list, 'match-1', 'offline', now);
    }

    assert.deepEqual(gaps, [0, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
  });

  it('falls back to queuedAt for an entry stored before attempts were stamped', () => {
    // Whatever is already in someone's localStorage has no lastAttemptAt.
    const list = [pending({ queuedAt: 1_000, attempts: 1 })];
    assert.equal(nextDue(list, 2_500), null);
    assert.notEqual(nextDue(list, 3_000), null);
  });

  it('is null for an empty list', () => {
    assert.equal(nextDue([], 5_000), null);
  });

  it('picks the first entry that is due', () => {
    const list = [
      pending({ matchId: 'waiting', queuedAt: 1_000, attempts: 5 }),
      pending({ matchId: 'due', queuedAt: 1_000, attempts: 0 }),
    ];
    assert.equal(nextDue(list, 1_500)?.matchId, 'due');
  });
});

describe('parsePending', () => {
  it('round-trips a real list', () => {
    const list = [pending({ matchId: 'a' }), pending({ matchId: 'b', attempts: 2 })];
    assert.deepEqual(parsePending(serializePending(list)), list);
  });

  it('is empty for nothing stored', () => {
    assert.deepEqual(parsePending(null), []);
    assert.deepEqual(parsePending(''), []);
  });

  /*
   * localStorage can hold anything, including half a value from a browser killed
   * mid-write. A dashboard that throws on load is worse than a lost retry.
   */
  it('never throws on junk', () => {
    const junk = [
      'not json',
      '{',
      '[{"matchId":',
      '{"matchId":"a"}',
      '[1,2,3]',
      'null',
      '"a string"',
      '[[]]',
    ];
    for (const raw of junk) {
      assert.deepEqual(parsePending(raw), [], JSON.stringify(raw));
    }
  });

  it('drops entries missing required fields but keeps the good ones', () => {
    const raw = JSON.stringify([
      pending({ matchId: 'good' }),
      { matchId: 'no-winner', scores: {}, queuedAt: 1, attempts: 0 },
      { winnerEntryId: 'x', scores: {}, queuedAt: 1, attempts: 0 },
      pending({ matchId: 'also-good' }),
    ]);
    assert.deepEqual(parsePending(raw).map((p) => p.matchId), ['good', 'also-good']);
  });

  it('drops an entry whose scores are not numbers', () => {
    const raw = JSON.stringify([{ ...pending(), scores: { 'entry-1': 'ten' } }]);
    assert.deepEqual(parsePending(raw), []);
  });

  it('drops an entry whose scores are an array', () => {
    const raw = JSON.stringify([{ ...pending(), scores: [10, 6] }]);
    assert.deepEqual(parsePending(raw), []);
  });

  it('keeps the last-attempt stamp across a reload', () => {
    const list = [pending({ attempts: 3, lastAttemptAt: 42_000 })];
    assert.deepEqual(parsePending(serializePending(list)), list);
  });

  it('drops an entry whose last-attempt stamp is not a number', () => {
    const raw = JSON.stringify([{ ...pending(), lastAttemptAt: 'yesterday' }]);
    assert.deepEqual(parsePending(raw), []);
  });

  it('keeps what the submitter was looking at across a reload', () => {
    // null ("no result yet") has to survive as null, not turn into undefined —
    // undefined means "do not check", and that is the unsafe one.
    const list = [
      pending({ matchId: 'first-report', basedOnWinnerEntryId: null }),
      pending({ matchId: 'edit', basedOnWinnerEntryId: 'entry-2' }),
    ];
    const restored = parsePending(serializePending(list));
    assert.equal(restored[0].basedOnWinnerEntryId, null);
    assert.equal(restored[1].basedOnWinnerEntryId, 'entry-2');
  });

  it('drops an entry whose basis is not an entry id or null', () => {
    const raw = JSON.stringify([{ ...pending(), basedOnWinnerEntryId: 7 }]);
    assert.deepEqual(parsePending(raw), []);
  });

  it('accepts an empty scores object', () => {
    const raw = JSON.stringify([pending({ scores: {} })]);
    assert.equal(parsePending(raw).length, 1);
  });

  it('caps what it reads back', () => {
    const raw = JSON.stringify(
      Array.from({ length: MAX_PENDING + 5 }, (_, i) => pending({ matchId: `m${i}` })),
    );
    assert.equal(parsePending(raw).length, MAX_PENDING);
  });
});

describe('isRetryable', () => {
  // Only a transport failure is worth retrying. A server rejection — not your
  // turn, match already decided — will never succeed, and retrying it forever
  // would hide the reason behind a permanent "not saved yet" badge.
  it('retries a fetch network failure', () => {
    assert.equal(isRetryable(new TypeError('Failed to fetch')), true);
  });

  it('retries an abort or timeout', () => {
    for (const name of ['AbortError', 'TimeoutError', 'NetworkError']) {
      const error = new Error('x');
      error.name = name;
      assert.equal(isRetryable(error), true, name);
    }
  });

  it('does not retry an ordinary error', () => {
    assert.equal(isRetryable(new Error('It is Team Three\'s pick.')), false);
    assert.equal(isRetryable('a string'), false);
    assert.equal(isRetryable(null), false);
    assert.equal(isRetryable(undefined), false);
  });
});
