import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { generateRoundRobin } from './engine/round-robin';
import { maxTeamPoints, pointsStillAvailable, type RemainingGame } from './points-remaining';

const BEER_PONG_MATRIX = { '1': 200, '2': 160, '3': 130, '4': 100, '5': 80, '6': 60, '7': 40, '8': 20 };

function game(overrides: Partial<RemainingGame> = {}): RemainingGame {
  return {
    id: 'g',
    name: 'Game',
    format: 'DOUBLE_ELIM',
    status: 'ACTIVE',
    entriesPerTeam: 1,
    entryAggregation: 'SUM',
    pointsMatrix: { '1': 100, '2': 70, '3': 50, '4': 30 },
    pointsPerWin: null,
    ...overrides,
  };
}

describe('maxTeamPoints, by placement', () => {
  it('is first place for a team with one entry', () => {
    assert.equal(maxTeamPoints(game(), 4), 100);
    assert.equal(maxTeamPoints(game({ format: 'SINGLE_ELIM' }), 4), 100);
    assert.equal(maxTeamPoints(game({ format: 'RANKED_FFA' }), 4), 100);
  });

  it('is first plus second for a team with two entries', () => {
    assert.equal(maxTeamPoints(game({ entriesPerTeam: 2, pointsMatrix: BEER_PONG_MATRIX }), 4), 360);
  });

  it('counts only the best entry under BEST aggregation', () => {
    assert.equal(
      maxTeamPoints(
        game({ entriesPerTeam: 2, pointsMatrix: BEER_PONG_MATRIX, entryAggregation: 'BEST' }),
        4,
      ),
      200,
    );
  });

  it('takes the best-paid placements even if the matrix is not in order', () => {
    assert.equal(
      maxTeamPoints(game({ entriesPerTeam: 2, pointsMatrix: { '1': 50, '2': 90, '3': 70 } }), 4),
      160,
    );
  });

  it('is unknown while the matrix pays nothing', () => {
    assert.equal(maxTeamPoints(game({ pointsMatrix: {} }), 4), null);
    assert.equal(maxTeamPoints(game({ pointsMatrix: { '1': 0, '2': 0 } }), 4), null);
  });
});

describe('maxTeamPoints, round robin', () => {
  const rr = (overrides: Partial<RemainingGame> = {}) =>
    game({ format: 'ROUND_ROBIN', pointsMatrix: {}, pointsPerWin: 40, ...overrides });

  it('is a win against every other team when each team is one entry', () => {
    assert.equal(maxTeamPoints(rr(), 4), 3 * 40);
  });

  it('is unknown until the points per win are set', () => {
    assert.equal(maxTeamPoints(rr({ pointsPerWin: null }), 4), null);
  });

  it('counts only the best entry under BEST aggregation', () => {
    // Eight entries: the best one can win seven.
    assert.equal(maxTeamPoints(rr({ entriesPerTeam: 2, entryAggregation: 'BEST' }), 4), 7 * 40);
  });

  /*
   * Tied to the real generator rather than to a formula of its own. If the
   * round robin ever stopped pairing team-mates, or paired anyone twice, the
   * ceiling here would be wrong and this is what would say so.
   */
  it('matches what the generated schedule can actually pay a team', () => {
    for (const entriesPerTeam of [1, 2, 3]) {
      const teams = ['A', 'B', 'C', 'D'];
      const entryIds = teams.flatMap((team) =>
        Array.from({ length: entriesPerTeam }, (_, index) => `${team}${index}`),
      );

      // Team A's best case: one win from every match that has an A entry in it.
      const bestCaseWins = generateRoundRobin(entryIds).filter((match) =>
        match.participants.some((entry) => entry.startsWith('A')),
      ).length;

      assert.equal(
        maxTeamPoints(rr({ entriesPerTeam, pointsPerWin: 10 }), teams.length),
        bestCaseWins * 10,
        `${entriesPerTeam} entries per team`,
      );
    }
  });
});

describe('pointsStillAvailable', () => {
  it('adds up the games that have not been scored, and only those', () => {
    const remaining = pointsStillAvailable(
      [
        game({ id: 'done', name: 'Done', status: 'COMPLETE' }),
        game({ id: 'live', name: 'Live', status: 'ACTIVE' }),
        game({ id: 'soon', name: 'Soon', status: 'SCHEDULED', entriesPerTeam: 2, pointsMatrix: BEER_PONG_MATRIX }),
        game({ id: 'idea', name: 'Idea', status: 'DRAFT', format: 'ROUND_ROBIN', pointsPerWin: 25 }),
      ],
      4,
    );

    assert.deepEqual(
      remaining.games.map((entry) => [entry.gameId, entry.max]),
      [
        ['live', 100],
        ['soon', 360],
        ['idea', 75],
      ],
    );
    assert.equal(remaining.perTeamMax, 535);
    assert.equal(remaining.unpriced, 0);
  });

  it('moves when a game is scored, and back when it is reopened', () => {
    const live = game({ id: 'x', status: 'ACTIVE' });
    assert.equal(pointsStillAvailable([live], 4).perTeamMax, 100);
    assert.equal(pointsStillAvailable([{ ...live, status: 'COMPLETE' }], 4).perTeamMax, 0);
    assert.equal(pointsStillAvailable([{ ...live, status: 'ACTIVE' }], 4).perTeamMax, 100);
  });

  it('counts a game with no points set apart from the total', () => {
    const remaining = pointsStillAvailable(
      [game({ id: 'a' }), game({ id: 'b', format: 'ROUND_ROBIN', pointsPerWin: null })],
      4,
    );
    assert.equal(remaining.perTeamMax, 100);
    assert.equal(remaining.unpriced, 1);
  });

  it('is zero with nothing left', () => {
    assert.deepEqual(pointsStillAvailable([game({ status: 'COMPLETE' })], 4), {
      perTeamMax: 0,
      games: [],
      unpriced: 0,
    });
  });
});
