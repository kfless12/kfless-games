import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { FactSide, MatchFact } from './match-facts';
import { isDecided } from './match-facts';
import { overallRating } from './profile';
import {
  playerRecords,
  scoutingVerdict,
  VERDICT_GAP,
  VERDICT_MIN_GAMES,
  winPercent,
  type RosterPlayer,
} from './records';

// Two teams of three. Team A: a1 a2 a3. Team B: b1 b2 b3.
const ROSTER: RosterPlayer[] = [
  { id: 'a1', teamId: 'A' },
  { id: 'a2', teamId: 'A' },
  { id: 'a3', teamId: 'A' },
  { id: 'b1', teamId: 'B' },
  { id: 'b2', teamId: 'B' },
  { id: 'b3', teamId: 'B' },
  { id: 'undrafted', teamId: null },
];

function side(teamId: string, overrides: Partial<FactSide> = {}): FactSide {
  return {
    entryId: `entry-${teamId}-${Math.random()}`,
    teamId,
    teamName: `Team ${teamId}`,
    teamColor: '#000000',
    label: `Team ${teamId}`,
    playerIds: [],
    isWinner: null,
    score: null,
    rank: null,
    ...overrides,
  };
}

let nextMatch = 0;
function match(sides: FactSide[], overrides: Partial<MatchFact> = {}): MatchFact {
  nextMatch += 1;
  return {
    matchId: `match-${nextMatch}`,
    gameId: 'game',
    gameName: 'Beer Pong',
    gameFormat: 'DOUBLE_ELIM',
    bracket: 'WINNERS',
    wholeTeamGame: false,
    completedAt: new Date(1_700_000_000_000 + nextMatch * 1000),
    sides,
    ...overrides,
  };
}

const win = (teamId: string, playerIds: string[] = []) => side(teamId, { isWinner: true, playerIds });
const loss = (teamId: string, playerIds: string[] = []) => side(teamId, { isWinner: false, playerIds });

describe('isDecided', () => {
  it('is a head-to-head match with exactly one winner', () => {
    assert.equal(isDecided(match([win('A'), loss('B')])), true);
  });

  it('is not a bye, a heat, or a match nobody won', () => {
    assert.equal(isDecided(match([win('A')])), false, 'a bye has one side');
    assert.equal(isDecided(match([win('A'), loss('B')], { bracket: 'HEAT' })), false);
    assert.equal(isDecided(match([side('A'), side('B')])), false, 'no winner recorded');
    assert.equal(isDecided(match([win('A'), win('B')])), false, 'two winners is not a result');
  });
});

describe('playerRecords', () => {
  it('gives the result to the players named in the entry, and to nobody else', () => {
    const records = playerRecords(
      [match([win('A', ['a1', 'a2']), loss('B', ['b1', 'b2'])])],
      ROSTER,
    );

    assert.deepEqual(records.get('a1'), { wins: 1, losses: 0 });
    assert.deepEqual(records.get('a2'), { wins: 1, losses: 0 });
    assert.deepEqual(records.get('b1'), { wins: 0, losses: 1 });
    assert.deepEqual(records.get('b2'), { wins: 0, losses: 1 });
    // The pair that did not play: no win for a3, no loss for b3.
    assert.equal(records.has('a3'), false);
    assert.equal(records.has('b3'), false);
  });

  it('gives a whole-team game to everyone on both teams', () => {
    const records = playerRecords(
      [match([win('A'), loss('B')], { wholeTeamGame: true, gameFormat: 'ROUND_ROBIN', bracket: 'RR' })],
      ROSTER,
    );

    for (const id of ['a1', 'a2', 'a3']) assert.deepEqual(records.get(id), { wins: 1, losses: 0 });
    for (const id of ['b1', 'b2', 'b3']) assert.deepEqual(records.get(id), { wins: 0, losses: 1 });
    assert.equal(records.has('undrafted'), false);
  });

  it('gives nobody a result when a multi-entry match has no lineup', () => {
    // Two entries per team and nobody named: the app does not know who played.
    const records = playerRecords([match([win('A'), loss('B')])], ROSTER);
    assert.equal(records.size, 0);
  });

  it('counts nothing for a bye, a heat or an undecided match', () => {
    const records = playerRecords(
      [
        match([win('A', ['a1'])]),
        match([win('A', ['a1']), loss('B', ['b1'])], { bracket: 'HEAT' }),
        match([side('A', { playerIds: ['a1'] }), side('B', { playerIds: ['b1'] })]),
      ],
      ROSTER,
    );
    assert.equal(records.size, 0);
  });

  it('adds up across matches, and takes a win back when the match is gone', () => {
    const first = match([win('A', ['a1']), loss('B', ['b1'])]);
    const second = match([win('A', ['a1']), loss('B', ['b2'])]);
    const third = match([loss('A', ['a1']), win('B', ['b1'])]);

    const all = playerRecords([first, second, third], ROSTER);
    assert.deepEqual(all.get('a1'), { wins: 2, losses: 1 });
    assert.deepEqual(all.get('b1'), { wins: 1, losses: 1 });

    // An undone result is simply a match that is no longer COMPLETE: it is not
    // in the facts, and the record moves with it.
    const afterUndo = playerRecords([first, third], ROSTER);
    assert.deepEqual(afterUndo.get('a1'), { wins: 1, losses: 1 });
    assert.equal(afterUndo.has('b2'), false);
  });

  it('counts a player once even if an entry lists them twice', () => {
    const records = playerRecords([match([win('A', ['a1', 'a1']), loss('B', ['b1'])])], ROSTER);
    assert.deepEqual(records.get('a1'), { wins: 1, losses: 0 });
  });
});

describe('winPercent', () => {
  it('is null before a first match and a rounded percentage after', () => {
    assert.equal(winPercent({ wins: 0, losses: 0 }), null);
    assert.equal(winPercent({ wins: 2, losses: 1 }), 67);
    assert.equal(winPercent({ wins: 0, losses: 4 }), 0);
    assert.equal(winPercent({ wins: 3, losses: 0 }), 100);
  });
});

describe('overallRating', () => {
  it('is the rounded mean of the ratings that were filled in', () => {
    assert.equal(overallRating({ beerPong: 90, chugging: 81 }), 86);
    assert.equal(overallRating({ beerPong: 90, chugging: null, flipCup: 70 }), 80);
  });

  it('is null with no ratings, and ignores things that are not ratings', () => {
    assert.equal(overallRating({}), null);
    assert.equal(overallRating({ beerPong: null, weight: 180, nickname: 'Tank' }), null);
  });
});

describe('scoutingVerdict', () => {
  const played = (wins: number, losses: number) => ({ wins, losses });

  it('makes no call without ratings, or before enough matches', () => {
    assert.deepEqual(scoutingVerdict(null, played(5, 0)), { kind: 'UNRATED' });
    assert.deepEqual(scoutingVerdict(90, played(1, 1)), { kind: 'TOO_EARLY', played: 2 });
    assert.equal(scoutingVerdict(90, played(1, VERDICT_MIN_GAMES - 1)).kind !== 'TOO_EARLY', true);
  });

  it('calls a card oversold when the rating outruns the record', () => {
    // Rated 90, won 1 of 4 (25%): 65 points of daylight.
    assert.deepEqual(scoutingVerdict(90, played(1, 3)), {
      kind: 'OVERSOLD',
      overall: 90,
      winPercent: 25,
      gap: 65,
    });
  });

  it('calls a sandbagger when the record outruns the rating', () => {
    assert.deepEqual(scoutingVerdict(40, played(4, 0)), {
      kind: 'SANDBAGGER',
      overall: 40,
      winPercent: 100,
      gap: -60,
    });
  });

  it('draws the line exactly at the gap', () => {
    // 2 of 4 is 50%.
    assert.equal(scoutingVerdict(50 + VERDICT_GAP, played(2, 2)).kind, 'OVERSOLD');
    assert.equal(scoutingVerdict(50 + VERDICT_GAP - 1, played(2, 2)).kind, 'AS_ADVERTISED');
    assert.equal(scoutingVerdict(50 - VERDICT_GAP, played(2, 2)).kind, 'SANDBAGGER');
    assert.equal(scoutingVerdict(50 - VERDICT_GAP + 1, played(2, 2)).kind, 'AS_ADVERTISED');
  });
});
