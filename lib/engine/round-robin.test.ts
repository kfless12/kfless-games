import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  computeStandings,
  generateRoundRobin,
  resolveRoundRobin,
  roundRobinScoreProblem,
  type RoundRobinResult,
} from './round-robin';

const FOUR = ['A', 'B', 'C', 'D'];

describe('generateRoundRobin', () => {
  // SPEC.md §6.3: "With 4 entries: 6 matches."
  it('produces 6 matches for 4 entries', () => {
    assert.equal(generateRoundRobin(FOUR).length, 6);
  });

  it('pairs every entry with every other exactly once', () => {
    for (const size of [2, 3, 4, 5, 6, 8]) {
      const ids = Array.from({ length: size }, (_, i) => `E${i + 1}`);
      const matches = generateRoundRobin(ids);

      assert.equal(matches.length, (size * (size - 1)) / 2, `${size} entries`);

      const pairs = matches.map((m) => [...m.participants].sort().join('v'));
      assert.equal(new Set(pairs).size, pairs.length, `${size}: duplicate pairing`);

      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) {
          const wanted = [ids[i], ids[j]].sort().join('v');
          assert.ok(pairs.includes(wanted), `${size}: ${wanted} never happens`);
        }
      }
    }
  });

  it('never has an entry playing twice in the same round', () => {
    for (const size of [3, 4, 5, 6, 7, 8]) {
      const ids = Array.from({ length: size }, (_, i) => `E${i + 1}`);
      const byRound = new Map<number, string[]>();
      for (const match of generateRoundRobin(ids)) {
        byRound.set(match.round, [...(byRound.get(match.round) ?? []), ...match.participants]);
      }
      for (const [round, players] of byRound) {
        assert.equal(new Set(players).size, players.length, `${size} entries, round ${round}`);
      }
    }
  });

  it('never pairs an entry with itself', () => {
    for (const match of generateRoundRobin(FOUR)) {
      assert.notEqual(match.participants[0], match.participants[1]);
    }
  });

  it('gives every match a unique key', () => {
    const keys = generateRoundRobin(Array.from({ length: 8 }, (_, i) => `E${i}`)).map((m) => m.key);
    assert.equal(new Set(keys).size, keys.length);
  });

  it('is empty below two entries', () => {
    assert.deepEqual(generateRoundRobin([]), []);
    assert.deepEqual(generateRoundRobin(['A']), []);
  });
});

/** Helper: score a match by participant ids. */
function score(
  matches: ReturnType<typeof generateRoundRobin>,
  a: string,
  b: string,
  scoreA: number,
  scoreB: number,
): RoundRobinResult {
  const match = matches.find(
    (m) => m.participants.includes(a) && m.participants.includes(b),
  )!;
  const forwards = match.participants[0] === a;
  return {
    matchKey: match.key,
    scores: forwards ? [scoreA, scoreB] : [scoreB, scoreA],
  };
}

describe('computeStandings', () => {
  const matches = generateRoundRobin(FOUR);

  it('counts wins, losses and differential', () => {
    const results = [
      score(matches, 'A', 'B', 10, 4),
      score(matches, 'A', 'C', 10, 8),
      score(matches, 'A', 'D', 10, 0),
      score(matches, 'B', 'C', 10, 9),
      score(matches, 'B', 'D', 10, 2),
      score(matches, 'C', 'D', 10, 5),
    ];
    const table = new Map(
      computeStandings(FOUR, matches, results).map((row) => [row.entryId, row]),
    );

    assert.deepEqual(
      { wins: table.get('A')!.wins, losses: table.get('A')!.losses },
      { wins: 3, losses: 0 },
    );
    assert.deepEqual(
      { wins: table.get('D')!.wins, losses: table.get('D')!.losses },
      { wins: 0, losses: 3 },
    );
    assert.equal(table.get('A')!.differential, 30 - 12);
    assert.equal(table.get('D')!.differential, 7 - 30);
  });

  it('counts nothing for a game not yet played', () => {
    const table = computeStandings(FOUR, matches, [score(matches, 'A', 'B', 10, 3)]);
    const byId = new Map(table.map((r) => [r.entryId, r]));
    assert.equal(byId.get('A')!.played, 1);
    assert.equal(byId.get('C')!.played, 0);
    assert.equal(byId.get('C')!.differential, 0);
  });

  it('includes entries with no results at all', () => {
    assert.equal(computeStandings(FOUR, matches, []).length, 4);
  });
});

describe('tie-breakers, in SPEC.md §6.3 order', () => {
  const matches = generateRoundRobin(FOUR);

  it('orders by wins first', () => {
    const results = [
      score(matches, 'A', 'B', 10, 1),
      score(matches, 'A', 'C', 10, 1),
      score(matches, 'A', 'D', 10, 1),
      score(matches, 'B', 'C', 10, 1),
      score(matches, 'B', 'D', 10, 1),
      score(matches, 'C', 'D', 10, 1),
    ];
    const { placements } = resolveRoundRobin(FOUR, matches, results);
    assert.deepEqual(placements.map((p) => p.entryId), ['A', 'B', 'C', 'D']);
  });

  // Head-to-head comes before differential, so an entry can win the tie despite
  // a much worse differential. This is the ordering SPEC.md §6.3 specifies.
  it('uses head-to-head before differential', () => {
    const results = [
      // A and B both finish 2-1. B beat A head to head; A has a far better
      // differential. Head-to-head must win, so B places above A.
      score(matches, 'A', 'B', 1, 10),
      score(matches, 'A', 'C', 20, 0),
      score(matches, 'A', 'D', 20, 0),
      score(matches, 'B', 'C', 0, 1),
      score(matches, 'B', 'D', 2, 1),
      score(matches, 'C', 'D', 0, 1),
    ];
    const { placements, standings } = resolveRoundRobin(FOUR, matches, results);
    const byId = new Map(standings.map((r) => [r.entryId, r]));

    assert.equal(byId.get('A')!.wins, 2, 'A should be 2-1');
    assert.equal(byId.get('B')!.wins, 2, 'B should be 2-1');
    assert.ok(
      byId.get('A')!.differential > byId.get('B')!.differential,
      `A should have the better differential: A=${byId.get('A')!.differential} B=${byId.get('B')!.differential}`,
    );

    const order = placements.map((p) => p.entryId);
    assert.ok(
      order.indexOf('B') < order.indexOf('A'),
      `B beat A head to head so should place above: got ${order.join(',')}`,
    );
  });

  it('falls back to differential when head-to-head is level', () => {
    // Only the A-B match is unplayed, so they have no head-to-head record.
    const results = [
      score(matches, 'A', 'C', 10, 0),
      score(matches, 'A', 'D', 10, 9),
      score(matches, 'B', 'C', 10, 9),
      score(matches, 'B', 'D', 10, 9),
      score(matches, 'C', 'D', 5, 4),
    ];
    const { placements, standings } = resolveRoundRobin(FOUR, matches, results);
    const byId = new Map(standings.map((r) => [r.entryId, r]));
    assert.equal(byId.get('A')!.wins, byId.get('B')!.wins);
    assert.ok(byId.get('A')!.differential > byId.get('B')!.differential);

    const order = placements.map((p) => p.entryId);
    assert.ok(order.indexOf('A') < order.indexOf('B'), order.join(','));
  });

  // SPEC.md §6.3: the third tie-breaker is a coin flip shown to the admin. It
  // must be surfaced, not silently invented.
  it('reports an unresolvable tie instead of guessing', () => {
    const results = [
      score(matches, 'A', 'B', 10, 10),
      score(matches, 'C', 'D', 10, 10),
      score(matches, 'A', 'C', 10, 10),
      score(matches, 'A', 'D', 10, 10),
      score(matches, 'B', 'C', 10, 10),
      score(matches, 'B', 'D', 10, 10),
    ];
    const { unresolvedTies, placements } = resolveRoundRobin(FOUR, matches, results);

    assert.ok(unresolvedTies.length > 0, 'a dead-level table should need a coin flip');
    assert.equal(unresolvedTies[0].length, 4, 'all four are level');
    // A usable order is still produced so the table can render.
    assert.deepEqual(placements.map((p) => p.placement), [1, 2, 3, 4]);
  });

  it('lets the admin break a tie, and stops reporting it once broken', () => {
    const results = [
      score(matches, 'A', 'B', 10, 10),
      score(matches, 'A', 'C', 10, 0),
      score(matches, 'A', 'D', 10, 0),
      score(matches, 'B', 'C', 10, 0),
      score(matches, 'B', 'D', 10, 0),
      score(matches, 'C', 'D', 10, 10),
    ];
    const before = resolveRoundRobin(FOUR, matches, results);
    assert.ok(before.unresolvedTies.some((tie) => tie.includes('A') && tie.includes('B')));

    const after = resolveRoundRobin(FOUR, matches, results, ['B', 'A']);
    const order = after.placements.map((p) => p.entryId);
    assert.ok(order.indexOf('B') < order.indexOf('A'), `admin chose B: got ${order.join(',')}`);
    assert.ok(
      !after.unresolvedTies.some((tie) => tie.includes('A') && tie.includes('B')),
      'the tie should no longer need a decision',
    );
  });

  it('gives a stable order while the admin is still deciding', () => {
    const results = [score(matches, 'A', 'B', 10, 10)];
    const first = resolveRoundRobin(FOUR, matches, results).placements;
    const second = resolveRoundRobin(FOUR, matches, results).placements;
    assert.deepEqual(first, second, 'polling must not reshuffle the table');
  });

  it('always assigns placements 1..N with no gaps', () => {
    const results = [
      score(matches, 'A', 'B', 10, 4),
      score(matches, 'C', 'D', 7, 7),
    ];
    const { placements } = resolveRoundRobin(FOUR, matches, results);
    assert.deepEqual(placements.map((p) => p.placement), [1, 2, 3, 4]);
    assert.equal(new Set(placements.map((p) => p.entryId)).size, 4);
  });
});

describe('a head-to-head cycle', () => {
  const matches = generateRoundRobin(FOUR);

  /*
   * A beats B, B beats C, C beats A. Pairwise head-to-head cannot order these
   * three, so the mini-table counts wins within the tied group instead — and
   * where that is level too, differential decides. This exact cycle turned up
   * on the first realistic run of a 4-entry round robin, so it is not exotic.
   */
  it('falls through to differential rather than producing an arbitrary order', () => {
    const results = [
      // A wins everything: 3-0, clear first.
      score(matches, 'A', 'B', 10, 1),
      score(matches, 'A', 'C', 10, 1),
      score(matches, 'A', 'D', 10, 1),
      // B, C, D each 1-2, in a cycle: B beats C, C beats D, D beats B.
      score(matches, 'B', 'C', 10, 3),
      score(matches, 'C', 'D', 10, 7),
      score(matches, 'D', 'B', 10, 5),
    ];

    const { standings, placements } = resolveRoundRobin(FOUR, matches, results);
    const byId = new Map(standings.map((row) => [row.entryId, row]));

    assert.equal(byId.get('A')!.wins, 3);
    for (const id of ['B', 'C', 'D']) {
      assert.equal(byId.get(id)!.wins, 1, `${id} should be 1-2`);
    }

    assert.equal(placements[0].entryId, 'A', 'the 3-0 entry still leads');

    // Each of the three has exactly one win inside the group, so the mini-table
    // is level and differential has to decide.
    const tied = placements.slice(1).map((p) => p.entryId);
    const byDifferential = [...tied].sort(
      (x, y) => byId.get(y)!.differential - byId.get(x)!.differential,
    );
    assert.deepEqual(tied, byDifferential, `expected differential order, got ${tied.join(',')}`);
  });

  it('lets the mini-table decide when it is not a cycle', () => {
    const results = [
      score(matches, 'A', 'B', 10, 1),
      score(matches, 'A', 'C', 10, 1),
      score(matches, 'A', 'D', 10, 1),
      // B beats both C and D, so B leads the mini-table despite a poor
      // differential; C beats D.
      score(matches, 'B', 'C', 6, 5),
      score(matches, 'B', 'D', 6, 5),
      score(matches, 'C', 'D', 10, 0),
    ];

    const { standings, placements } = resolveRoundRobin(FOUR, matches, results);
    const byId = new Map(standings.map((row) => [row.entryId, row]));

    assert.equal(byId.get('B')!.wins, 2);
    assert.equal(byId.get('C')!.wins, 1);
    const order = placements.map((p) => p.entryId);
    assert.deepEqual(order, ['A', 'B', 'C', 'D'], `got ${order.join(',')}`);
  });

  it('is deterministic across repeated calls with a cycle present', () => {
    const results = [
      score(matches, 'A', 'B', 10, 1),
      score(matches, 'A', 'C', 10, 1),
      score(matches, 'A', 'D', 10, 1),
      score(matches, 'B', 'C', 10, 9),
      score(matches, 'C', 'D', 10, 9),
      score(matches, 'D', 'B', 10, 9),
    ];
    const first = resolveRoundRobin(FOUR, matches, results).placements.map((p) => p.entryId);
    const second = resolveRoundRobin(FOUR, matches, results).placements.map((p) => p.entryId);
    assert.deepEqual(first, second);
  });
});

/** Helper: a result that names its winner, as a submitted match does. */
function declared(
  matches: ReturnType<typeof generateRoundRobin>,
  winner: string,
  loser: string,
  winnerScore: number,
  loserScore: number,
): RoundRobinResult {
  const match = matches.find(
    (m) => m.participants.includes(winner) && m.participants.includes(loser),
  )!;
  const forwards = match.participants[0] === winner;
  return {
    matchKey: match.key,
    scores: forwards ? [winnerScore, loserScore] : [loserScore, winnerScore],
    winner: forwards ? 0 : 1,
  };
}

/*
 * The match form asks "who won?" and treats cups as optional. So the declared
 * winner is the fact and the scores are colour: someone typing 5-5, or the cups
 * the wrong way round, has still said who won. Counting the win from the scores
 * instead paid the points to the wrong team while the match card showed a tick
 * next to the right one.
 */
describe('a declared winner decides the win', () => {
  const matches = generateRoundRobin(FOUR);

  it('credits the declared winner when the scores are level', () => {
    const table = computeStandings(FOUR, matches, [declared(matches, 'A', 'B', 5, 5)]);
    const byId = new Map(table.map((row) => [row.entryId, row]));

    assert.deepEqual(
      { wins: byId.get('A')!.wins, losses: byId.get('A')!.losses },
      { wins: 1, losses: 0 },
    );
    assert.deepEqual(
      { wins: byId.get('B')!.wins, losses: byId.get('B')!.losses },
      { wins: 0, losses: 1 },
    );
  });

  it('credits the declared winner even when the scores point the other way', () => {
    // Cups typed backwards. The winner is still the winner; the differential is
    // what was typed, because that is the only record of it.
    const table = computeStandings(FOUR, matches, [declared(matches, 'A', 'B', 3, 10)]);
    const byId = new Map(table.map((row) => [row.entryId, row]));

    assert.equal(byId.get('A')!.wins, 1);
    assert.equal(byId.get('B')!.wins, 0);
    assert.equal(byId.get('B')!.losses, 1);
    assert.equal(byId.get('A')!.differential, -7);
  });

  it('pays every win in a table where no score separates anyone', () => {
    // Six results, every one of them 0-0 with a winner named. Scores alone see
    // six draws and four entries on zero wins.
    const results = [
      declared(matches, 'A', 'B', 0, 0),
      declared(matches, 'A', 'C', 0, 0),
      declared(matches, 'A', 'D', 0, 0),
      declared(matches, 'B', 'C', 0, 0),
      declared(matches, 'B', 'D', 0, 0),
      declared(matches, 'C', 'D', 0, 0),
    ];
    const { placements, standings, unresolvedTies } = resolveRoundRobin(FOUR, matches, results);

    assert.deepEqual(placements.map((p) => p.entryId), ['A', 'B', 'C', 'D']);
    assert.deepEqual(standings.map((row) => row.wins), [3, 2, 1, 0]);
    assert.deepEqual(unresolvedTies, [], 'nobody is level, so no coin flip');
  });

  it('uses the declared winner in the head-to-head mini-table too', () => {
    // A and B both finish 2-1, and A has much the better differential. B beat
    // A, declared on level cups — head-to-head has to see that win. Read off
    // the scores it is a draw, B is 1-1-1, and A finishes above the team that
    // beat it.
    const results = [
      declared(matches, 'B', 'A', 5, 5),
      declared(matches, 'A', 'C', 10, 0),
      declared(matches, 'A', 'D', 10, 0),
      declared(matches, 'C', 'B', 1, 0),
      declared(matches, 'B', 'D', 2, 1),
      declared(matches, 'D', 'C', 1, 0),
    ];
    const { placements, standings, unresolvedTies } = resolveRoundRobin(FOUR, matches, results);
    const byId = new Map(standings.map((row) => [row.entryId, row]));

    assert.equal(byId.get('A')!.wins, 2, 'A should be 2-1');
    assert.equal(byId.get('B')!.wins, 2, 'B should be 2-1');
    assert.ok(
      byId.get('A')!.differential > byId.get('B')!.differential,
      'A should have the better differential, so only head-to-head can put B first',
    );

    assert.deepEqual(placements.map((p) => p.entryId), ['B', 'A', 'D', 'C']);
    assert.deepEqual(unresolvedTies, []);
  });

  it('still reads the winner off the scores when none was declared', () => {
    const table = computeStandings(FOUR, matches, [score(matches, 'A', 'B', 10, 4)]);
    const byId = new Map(table.map((row) => [row.entryId, row]));
    assert.equal(byId.get('A')!.wins, 1);
    assert.equal(byId.get('B')!.losses, 1);
  });

  it('treats an undeclared level score as a draw, with no win for anyone', () => {
    const table = computeStandings(FOUR, matches, [score(matches, 'A', 'B', 7, 7)]);
    const byId = new Map(table.map((row) => [row.entryId, row]));
    assert.equal(byId.get('A')!.wins + byId.get('B')!.wins, 0);
    assert.equal(byId.get('A')!.losses + byId.get('B')!.losses, 0);
  });
});

describe('roundRobinScoreProblem', () => {
  it('accepts no scores at all — cups are optional', () => {
    assert.equal(roundRobinScoreProblem({ winnerScore: null, loserScore: null }), null);
  });

  it('accepts a winner on the higher score, or level', () => {
    assert.equal(roundRobinScoreProblem({ winnerScore: 10, loserScore: 4 }), null);
    assert.equal(roundRobinScoreProblem({ winnerScore: 6, loserScore: 6 }), null);
    assert.equal(roundRobinScoreProblem({ winnerScore: 1, loserScore: 0 }), null);
  });

  it('refuses a winner on the lower score', () => {
    // Either the wrong side was ticked or the cups are backwards. Both feed the
    // differential tie-breaker, so it has to be put right rather than stored.
    assert.match(roundRobinScoreProblem({ winnerScore: 4, loserScore: 10 }) ?? '', /lower score/);
    assert.match(roundRobinScoreProblem({ winnerScore: 0, loserScore: 1 }) ?? '', /lower score/);
  });

  it('refuses half a score', () => {
    // A blank counts as zero in the differential, so "10 and blank" would be
    // stored as a 10-0 nobody played.
    assert.match(roundRobinScoreProblem({ winnerScore: 10, loserScore: null }) ?? '', /both/);
    assert.match(roundRobinScoreProblem({ winnerScore: null, loserScore: 3 }) ?? '', /both/);
  });
});
