import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  countPlayable,
  groupMatches,
  isBye,
  isDormantReset,
  matchAnchorId,
  matchHref,
  matchTitle,
  type ViewMatch,
} from './game-view';

function match(overrides: Partial<ViewMatch> & { id: string }): ViewMatch {
  return {
    bracket: 'WINNERS',
    round: 1,
    slot: 0,
    status: 'READY',
    queuePosition: null,
    completedAt: null,
    filledSides: 2,
    totalSides: 2,
    ...overrides,
  };
}

const ids = (list: ViewMatch[]) => list.map((entry) => entry.id);

describe('groupMatches', () => {
  it('puts a match with both sides and no result under play now', () => {
    const groups = groupMatches([match({ id: 'ready' })]);
    assert.deepEqual(ids(groups.playNow), ['ready']);
    assert.deepEqual(groups.results, []);
    assert.deepEqual(groups.waiting, []);
  });

  it('puts a decided match under results', () => {
    const groups = groupMatches([
      match({ id: 'done', status: 'COMPLETE', completedAt: new Date(1_000) }),
    ]);
    assert.deepEqual(ids(groups.results), ['done']);
    assert.deepEqual(groups.playNow, []);
  });

  it('puts a match still short of a side under waiting', () => {
    const groups = groupMatches([
      match({ id: 'half', status: 'PENDING', filledSides: 1 }),
      match({ id: 'empty', status: 'PENDING', filledSides: 0, slot: 1 }),
    ]);
    assert.deepEqual(ids(groups.waiting), ['half', 'empty']);
    assert.deepEqual(groups.playNow, []);
  });

  // Whatever the status column says, a match with an empty slot cannot be
  // reported, so it must not be offered as playable.
  it('never offers a match with an empty side as playable', () => {
    const groups = groupMatches([match({ id: 'odd', status: 'READY', filledSides: 1 })]);
    assert.deepEqual(groups.playNow, []);
    assert.deepEqual(ids(groups.waiting), ['odd']);
  });

  it('accounts for every match exactly once, byes aside', () => {
    const all = [
      match({ id: 'a' }),
      match({ id: 'b', status: 'IN_PROGRESS', slot: 1 }),
      match({ id: 'c', status: 'COMPLETE', completedAt: new Date(5), slot: 2 }),
      match({ id: 'd', status: 'PENDING', filledSides: 1, round: 2 }),
      match({ id: 'bye', status: 'COMPLETE', filledSides: 1, slot: 3 }),
    ];
    const groups = groupMatches(all);
    const placed = [...groups.playNow, ...groups.results, ...groups.waiting];
    assert.deepEqual(ids(placed).sort(), ['a', 'b', 'c', 'd']);
  });
});

describe('play-now order', () => {
  it('leads with the match that is under way', () => {
    const groups = groupMatches([
      match({ id: 'next', slot: 0 }),
      match({ id: 'live', slot: 3, status: 'IN_PROGRESS' }),
    ]);
    assert.deepEqual(ids(groups.playNow), ['live', 'next']);
  });

  it('respects a bump ahead of round order', () => {
    const groups = groupMatches([
      match({ id: 'early', round: 1 }),
      match({ id: 'bumped', round: 2, queuePosition: -1 }),
    ]);
    assert.deepEqual(ids(groups.playNow), ['bumped', 'early']);
  });

  it('keeps a started match ahead of a bumped one — people are at the table', () => {
    const groups = groupMatches([
      match({ id: 'bumped', queuePosition: -5 }),
      match({ id: 'live', status: 'IN_PROGRESS', slot: 1 }),
    ]);
    assert.deepEqual(ids(groups.playNow), ['live', 'bumped']);
  });

  // The way a double elimination is actually played: both brackets' round 1
  // before anybody's round 2.
  it('goes round by round across brackets, not bracket by bracket', () => {
    const groups = groupMatches([
      match({ id: 'W2', bracket: 'WINNERS', round: 2 }),
      match({ id: 'L1', bracket: 'LOSERS', round: 1 }),
      match({ id: 'W1b', bracket: 'WINNERS', round: 1, slot: 1 }),
      match({ id: 'W1a', bracket: 'WINNERS', round: 1, slot: 0 }),
    ]);
    assert.deepEqual(ids(groups.playNow), ['W1a', 'W1b', 'L1', 'W2']);
  });
});

describe('results order', () => {
  // The result most likely to need correcting is the one just entered.
  it('shows the most recently decided first', () => {
    const groups = groupMatches([
      match({ id: 'first', status: 'COMPLETE', completedAt: new Date(1_000) }),
      match({ id: 'third', status: 'COMPLETE', completedAt: new Date(3_000), slot: 2 }),
      match({ id: 'second', status: 'COMPLETE', completedAt: new Date(2_000), slot: 1 }),
    ]);
    assert.deepEqual(ids(groups.results), ['third', 'second', 'first']);
  });

  it('is stable when several were decided at the same instant', () => {
    const at = new Date(9_000);
    const input = [
      match({ id: 'r1', status: 'COMPLETE', completedAt: at, round: 1 }),
      match({ id: 'r3', status: 'COMPLETE', completedAt: at, round: 3 }),
      match({ id: 'r2', status: 'COMPLETE', completedAt: at, round: 2 }),
    ];
    assert.deepEqual(ids(groupMatches(input).results), ['r3', 'r2', 'r1']);
    assert.deepEqual(ids(groupMatches([...input].reverse()).results), ['r3', 'r2', 'r1']);
  });

  it('leaves out a bye, which nobody played', () => {
    const groups = groupMatches([
      match({ id: 'bye', status: 'COMPLETE', filledSides: 1, completedAt: new Date(1) }),
      match({ id: 'real', status: 'COMPLETE', completedAt: new Date(2), slot: 1 }),
    ]);
    assert.deepEqual(ids(groups.results), ['real']);
  });
});

describe('the grand-final reset', () => {
  const reset = (overrides: Partial<ViewMatch> = {}) =>
    match({ id: 'reset', bracket: 'GRAND_FINAL', round: 2, status: 'PENDING', filledSides: 0, ...overrides });

  it('is dormant until the grand final sends somebody into it', () => {
    assert.equal(isDormantReset(reset()), true);
    assert.equal(isDormantReset(reset({ status: 'READY', filledSides: 2 })), false);
    assert.equal(isDormantReset(reset({ status: 'COMPLETE', filledSides: 2 })), false);
  });

  it('is only ever the reset — not the grand final, not an empty winners match', () => {
    assert.equal(
      isDormantReset(match({ id: 'gf', bracket: 'GRAND_FINAL', round: 1, status: 'PENDING', filledSides: 0 })),
      false,
    );
    assert.equal(
      isDormantReset(match({ id: 'w', bracket: 'WINNERS', round: 2, status: 'PENDING', filledSides: 0 })),
      false,
    );
  });

  it('sorts last among the waiting, since it may never be played', () => {
    const groups = groupMatches([
      reset(),
      match({ id: 'gf', bracket: 'GRAND_FINAL', round: 1, status: 'PENDING', filledSides: 0 }),
      match({ id: 'lf', bracket: 'LOSERS', round: 4, status: 'PENDING', filledSides: 1 }),
    ]);
    assert.deepEqual(ids(groups.waiting), ['lf', 'gf', 'reset']);
  });

  it('is played like any other match once it is called for', () => {
    const groups = groupMatches([reset({ status: 'READY', filledSides: 2 })]);
    assert.deepEqual(ids(groups.playNow), ['reset']);
  });
});

describe('countPlayable', () => {
  const played = (id: string, slot: number) =>
    match({ id, slot, status: 'COMPLETE', completedAt: new Date(slot) });

  // A finished beer pong bracket is 14 matches and a reset nobody needed.
  // "14/15 played" reads as a game with one still to go.
  it('does not count a reset that was never called for', () => {
    const bracket = [
      ...Array.from({ length: 14 }, (_, index) => played(`m${index}`, index)),
      match({ id: 'reset', bracket: 'GRAND_FINAL', round: 2, status: 'PENDING', filledSides: 0 }),
    ];
    assert.deepEqual(countPlayable(bracket), { played: 14, total: 14 });
  });

  it('counts the reset once it is called for', () => {
    const bracket = [
      ...Array.from({ length: 14 }, (_, index) => played(`m${index}`, index)),
      match({ id: 'reset', bracket: 'GRAND_FINAL', round: 2, status: 'READY', filledSides: 2 }),
    ];
    assert.deepEqual(countPlayable(bracket), { played: 14, total: 15 });
  });

  it('counts unplayed matches towards the total', () => {
    assert.deepEqual(
      countPlayable([played('a', 0), match({ id: 'b', slot: 1 }), match({ id: 'c', status: 'PENDING', filledSides: 0, slot: 2 })]),
      { played: 1, total: 3 },
    );
  });

  it('leaves byes out of both numbers', () => {
    const bye = match({ id: 'bye', status: 'COMPLETE', filledSides: 1 });
    assert.equal(isBye(bye), true);
    assert.deepEqual(countPlayable([bye, played('a', 1)]), { played: 1, total: 1 });
  });

  it('is zero of zero for a game with nothing built', () => {
    assert.deepEqual(countPlayable([]), { played: 0, total: 0 });
  });
});

describe('matchHref', () => {
  it('points the hash at the same id the card renders', () => {
    const href = matchHref('game-1', 'match-9');
    assert.equal(href, '/games/game-1?match=match-9#match-match-9');
    assert.ok(href.endsWith(`#${matchAnchorId('match-9')}`));
  });
});

describe('matchTitle', () => {
  const double = { singleElimination: false };

  it('names the rounds of a double elimination', () => {
    assert.equal(matchTitle({ bracket: 'WINNERS', round: 1, lastRound: 3, ...double }), 'Winners round 1');
    assert.equal(matchTitle({ bracket: 'WINNERS', round: 3, lastRound: 3, ...double }), 'Winners final');
    assert.equal(matchTitle({ bracket: 'LOSERS', round: 2, lastRound: 4, ...double }), 'Losers round 2');
    assert.equal(matchTitle({ bracket: 'LOSERS', round: 4, lastRound: 4, ...double }), 'Losers final');
  });

  it('tells the grand final from its reset', () => {
    assert.equal(matchTitle({ bracket: 'GRAND_FINAL', round: 1, lastRound: 2, ...double }), 'Grand final');
    assert.equal(matchTitle({ bracket: 'GRAND_FINAL', round: 2, lastRound: 2, ...double }), 'Grand final reset');
  });

  it('calls the last round of a single elimination the final, with no "winners"', () => {
    const single = { singleElimination: true };
    assert.equal(matchTitle({ bracket: 'WINNERS', round: 1, lastRound: 2, ...single }), 'Round 1');
    assert.equal(matchTitle({ bracket: 'WINNERS', round: 2, lastRound: 2, ...single }), 'Final');
  });

  it('numbers round-robin rounds plainly', () => {
    assert.equal(matchTitle({ bracket: 'RR', round: 2, lastRound: 3, ...double }), 'Round 2');
  });
});
