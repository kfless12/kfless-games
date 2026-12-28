import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildFeed, feedHeadline, timeAgo } from './feed';
import type { FactSide, MatchFact } from './match-facts';

const T0 = 1_700_000_000_000;

function side(label: string, overrides: Partial<FactSide> = {}): FactSide {
  return {
    entryId: `entry-${label}`,
    teamId: `team-${label}`,
    teamName: label,
    teamColor: '#112233',
    label,
    playerIds: [],
    isWinner: null,
    score: null,
    rank: null,
    ...overrides,
  };
}

function fact(id: string, secondsAfter: number, sides: FactSide[], overrides: Partial<MatchFact> = {}): MatchFact {
  return {
    matchId: id,
    gameId: 'game-1',
    gameName: 'Beer Pong',
    gameFormat: 'DOUBLE_ELIM',
    bracket: 'WINNERS',
    wholeTeamGame: false,
    completedAt: new Date(T0 + secondsAfter * 1000),
    sides,
    ...overrides,
  };
}

const decided = (id: string, secondsAfter: number, winner = 'Aces', loser = 'Brews') =>
  fact(id, secondsAfter, [
    side(winner, { isWinner: true, score: 10 }),
    side(loser, { isWinner: false, score: 4 }),
  ]);

describe('buildFeed', () => {
  it('lists results newest first, whatever order they arrive in', () => {
    const feed = buildFeed([decided('old', 10), decided('newest', 300), decided('middle', 120)], 10);
    assert.deepEqual(
      feed.map((item) => item.matchId),
      ['newest', 'middle', 'old'],
    );
  });

  it('keeps only the newest when there are more than the limit', () => {
    const feed = buildFeed([decided('a', 1), decided('b', 2), decided('c', 3)], 2);
    assert.deepEqual(
      feed.map((item) => item.matchId),
      ['c', 'b'],
    );
    assert.deepEqual(buildFeed([decided('a', 1)], 0), []);
  });

  it('names the winner first, with the score winner-first', () => {
    // The loser is stored in the first slot: the order of the sides must not matter.
    const [item] = buildFeed(
      [
        fact('m', 5, [
          side('Brews', { isWinner: false, score: 4 }),
          side('Aces', { isWinner: true, score: 10 }),
        ]),
      ],
      5,
    );

    assert.equal(item.winnerLabel, 'Aces');
    assert.equal(item.loserLabel, 'Brews');
    assert.equal(item.score, '10\u20134');
    assert.equal(feedHeadline(item), 'Aces beat Brews');
  });

  it('shows no score when either side has none', () => {
    const [item] = buildFeed(
      [fact('m', 5, [side('Aces', { isWinner: true, score: 10 }), side('Brews', { isWinner: false })])],
      5,
    );
    assert.equal(item.score, null);
  });

  it('leaves out byes and matches with no winner', () => {
    const feed = buildFeed(
      [
        fact('bye', 400, [side('Aces', { isWinner: true })]),
        fact('undecided', 300, [side('Aces'), side('Brews')]),
        decided('real', 100),
      ],
      10,
    );
    assert.deepEqual(
      feed.map((item) => item.matchId),
      ['real'],
    );
  });

  it('reports a heat by whoever finished first', () => {
    const [item] = buildFeed(
      [
        fact(
          'heat',
          50,
          [side('Brews', { rank: 2 }), side('Aces', { rank: 1 }), side('Cups', { rank: 3 })],
          { bracket: 'HEAT', gameFormat: 'RANKED_FFA', gameName: 'Tug of War' },
        ),
      ],
      5,
    );

    assert.equal(item.kind, 'HEAT');
    assert.equal(item.winnerLabel, 'Aces');
    assert.equal(item.loserLabel, null);
    assert.equal(feedHeadline(item), 'Aces won the heat');
  });

  it('leaves out a heat nobody has been placed first in', () => {
    const feed = buildFeed(
      [fact('heat', 50, [side('Brews'), side('Aces')], { bracket: 'HEAT' })],
      5,
    );
    assert.deepEqual(feed, []);
  });

  it('keeps a stable order for results completed in the same instant', () => {
    const first = buildFeed([decided('a', 7), decided('b', 7), decided('c', 7)], 10);
    const second = buildFeed([decided('c', 7), decided('a', 7), decided('b', 7)], 10);
    assert.deepEqual(
      first.map((item) => item.matchId),
      second.map((item) => item.matchId),
    );
  });
});

describe('timeAgo', () => {
  const now = new Date(T0);
  const ago = (seconds: number) => timeAgo(new Date(T0 - seconds * 1000), now);

  it('is coarse, and changes unit at the boundaries', () => {
    assert.equal(ago(0), 'just now');
    assert.equal(ago(59), 'just now');
    assert.equal(ago(60), '1 min ago');
    assert.equal(ago(59 * 60 + 59), '59 min ago');
    assert.equal(ago(60 * 60), '1 hr ago');
    assert.equal(ago(23 * 3600 + 3599), '23 hr ago');
    assert.equal(ago(24 * 3600), 'yesterday');
    assert.equal(ago(2 * 24 * 3600), '2 days ago');
  });

  it('never talks about the future, and says nothing with no time', () => {
    assert.equal(ago(-30), 'just now');
    assert.equal(timeAgo(null, now), null);
  });
});
