import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { computeAwards, type Award, type AwardPlayer } from './awards';
import type { FactSide, MatchFact } from './match-facts';
import type { PlayerRecord } from './records';

/*
 * Thirteen drafted players and four captains, like the event. Records are
 * handed in directly: how a record is derived is lib/records.test.ts's
 * business, and these tests are about who gets which award.
 */
function roster(): AwardPlayer[] {
  const captains = ['c1', 'c2', 'c3', 'c4'].map((id) => ({
    id,
    fullName: `Captain ${id}`,
    isCaptain: true,
    draftPickNumber: null,
    isMisterIrrelevant: false,
    overall: 60,
  }));
  const drafted = Array.from({ length: 13 }, (_, index) => ({
    id: `p${index + 1}`,
    fullName: `Pick ${String(index + 1).padStart(2, '0')}`,
    isCaptain: false,
    draftPickNumber: index + 1,
    isMisterIrrelevant: index + 1 === 13,
    overall: 60,
  }));
  return [...captains, ...drafted];
}

const rec = (wins: number, losses: number): PlayerRecord => ({ wins, losses });

function awardsFor(
  records: Record<string, PlayerRecord>,
  options: { players?: AwardPlayer[]; facts?: MatchFact[] } = {},
): Award[] {
  return computeAwards({
    players: options.players ?? roster(),
    records: new Map(Object.entries(records)),
    facts: options.facts ?? [],
  });
}

const find = (awards: Award[], key: Award['key']) => awards.find((award) => award.key === key);
const playersOf = (award: Award | undefined) =>
  award && award.kind === 'PLAYER' ? award.playerIds : undefined;

describe('MVP', () => {
  it('goes to the most wins', () => {
    const awards = awardsFor({ p3: rec(7, 2), p4: rec(6, 0), c1: rec(2, 2) });
    assert.deepEqual(playersOf(find(awards, 'MVP')), ['p3']);
    assert.match(find(awards, 'MVP')!.citation, /won 7 of 9 \(78%\)/);
  });

  it('breaks level wins on fewer losses', () => {
    const awards = awardsFor({ p3: rec(7, 4), p4: rec(7, 1) });
    assert.deepEqual(playersOf(find(awards, 'MVP')), ['p4']);
  });

  it('is shared by identical records, in name order, and says so', () => {
    const awards = awardsFor({ p9: rec(8, 5), p2: rec(8, 5), p5: rec(8, 6) });
    const mvp = find(awards, 'MVP')!;
    assert.deepEqual(playersOf(mvp), ['p2', 'p9']);
    assert.equal(mvp.title, 'Most valuable players');
  });

  it('is not given when nobody has won a match', () => {
    assert.equal(find(awardsFor({ p1: rec(0, 3) }), 'MVP'), undefined);
    assert.equal(find(awardsFor({}), 'MVP'), undefined);
  });
});

describe('steal and bust of the draft', () => {
  it('takes the steal from the second half of the draft, by win percentage', () => {
    // 13 picks: 1-6 are the first half, 7-13 the second.
    const awards = awardsFor({
      p2: rec(9, 0), // better record, but picked second: no steal
      p8: rec(6, 2),
      p11: rec(7, 3),
    });
    assert.deepEqual(playersOf(find(awards, 'DRAFT_STEAL')), ['p8']);
    assert.match(find(awards, 'DRAFT_STEAL')!.citation, /Pick 8 of 13/);
  });

  it('gives a level steal to the later pick', () => {
    const awards = awardsFor({ p8: rec(6, 2), p12: rec(6, 2) });
    assert.deepEqual(playersOf(find(awards, 'DRAFT_STEAL')), ['p12']);
  });

  it('takes the bust from the first half, by the worst percentage', () => {
    const awards = awardsFor({
      p1: rec(2, 6),
      p4: rec(1, 7),
      p10: rec(0, 9), // worse, but nobody expected much of pick 10
    });
    assert.deepEqual(playersOf(find(awards, 'DRAFT_BUST')), ['p4']);
  });

  it('gives a level bust to the earlier pick', () => {
    const awards = awardsFor({ p2: rec(1, 7), p5: rec(1, 7) });
    assert.deepEqual(playersOf(find(awards, 'DRAFT_BUST')), ['p2']);
  });

  it('needs three matches, a winning steal and a losing bust', () => {
    const awards = awardsFor({
      p9: rec(2, 0), // perfect, but two matches is not a body of work
      p10: rec(2, 3), // second half, but did not win half
      p1: rec(0, 2), // first half and winless, but only two matches
      p3: rec(2, 2), // first half, broke even: not a bust
    });
    assert.equal(find(awards, 'DRAFT_STEAL'), undefined);
    assert.equal(find(awards, 'DRAFT_BUST'), undefined);
  });

  it('never involves a captain, who was not drafted', () => {
    const awards = awardsFor({ c1: rec(0, 9), c2: rec(9, 0) });
    assert.equal(find(awards, 'DRAFT_STEAL'), undefined);
    assert.equal(find(awards, 'DRAFT_BUST'), undefined);
  });
});

describe('Mister Irrelevant', () => {
  it('gets a revenge when the last pick wins at least half', () => {
    const award = find(awardsFor({ p13: rec(5, 5) }), 'MISTER_IRRELEVANT')!;
    assert.deepEqual(playersOf(award), ['p13']);
    assert.match(award.title, /revenge/);
    assert.match(award.citation, /won 5 of 10 \(50%\)/);
  });

  it('gets no revenge below half', () => {
    const award = find(awardsFor({ p13: rec(4, 5) }), 'MISTER_IRRELEVANT')!;
    assert.equal(award.title, 'Mister Irrelevant');
    assert.match(award.citation, /As billed/);
  });

  it('is mentioned even without a match', () => {
    const award = find(awardsFor({}), 'MISTER_IRRELEVANT')!;
    assert.match(award.citation, /Never got a match/);
  });

  it('is absent until someone holds pick 13', () => {
    const undrafted = roster().filter((player) => player.id !== 'p13');
    assert.equal(find(awardsFor({}, { players: undrafted }), 'MISTER_IRRELEVANT'), undefined);
  });
});

describe('the card against the record', () => {
  const withOverall = (overrides: Record<string, number | null>) =>
    roster().map((player) => (player.id in overrides ? { ...player, overall: overrides[player.id] } : player));

  it('names the widest gap each way', () => {
    const players = withOverall({ p1: 95, p2: 90, p3: 20, p4: 30 });
    const awards = awardsFor(
      {
        p1: rec(1, 3), // 95 against 25%: 70 over
        p2: rec(2, 2), // 90 against 50%: 40 over
        p3: rec(4, 0), // 20 against 100%: 80 under
        p4: rec(3, 1), // 30 against 75%: 45 under
      },
      { players },
    );

    assert.deepEqual(playersOf(find(awards, 'OVERSOLD')), ['p1']);
    assert.deepEqual(playersOf(find(awards, 'SANDBAGGER')), ['p3']);
    assert.match(find(awards, 'OVERSOLD')!.citation, /Rated 95.*Won 25%/);
  });

  it('gives neither when every card is about right', () => {
    const awards = awardsFor({ p1: rec(2, 2), p2: rec(3, 2) });
    assert.equal(find(awards, 'OVERSOLD'), undefined);
    assert.equal(find(awards, 'SANDBAGGER'), undefined);
  });

  it('leaves out a card with no ratings', () => {
    const players = withOverall({ p1: null });
    assert.equal(find(awardsFor({ p1: rec(0, 5) }, { players }), 'OVERSOLD'), undefined);
  });
});

describe('matches', () => {
  let n = 0;
  const side = (label: string, isWinner: boolean, score: number | null): FactSide => ({
    entryId: `e-${label}-${(n += 1)}`,
    teamId: label,
    teamName: label,
    teamColor: '#000000',
    label,
    playerIds: [],
    isWinner,
    score,
    rank: null,
  });
  const fact = (id: string, winnerScore: number | null, loserScore: number | null, at = 0): MatchFact => ({
    matchId: id,
    gameId: `game-${id}`,
    gameName: 'Quarters',
    gameFormat: 'ROUND_ROBIN',
    bracket: 'RR',
    wholeTeamGame: true,
    completedAt: new Date(1_700_000_000_000 + at * 1000),
    sides: [side('Brews', false, loserScore), side('Aces', true, winnerScore)],
  });

  it('finds the widest and the narrowest margin', () => {
    const awards = awardsFor({}, { facts: [fact('a', 10, 7), fact('b', 10, 0), fact('c', 10, 9)] });
    const blowout = find(awards, 'BLOWOUT')!;
    const closest = find(awards, 'NAIL_BITER')!;

    assert.equal(blowout.kind === 'MATCH' && blowout.matchId, 'b');
    assert.equal(closest.kind === 'MATCH' && closest.matchId, 'c');
    assert.equal(blowout.citation, 'Aces beat Brews 10\u20130 at Quarters.');
  });

  it('prefers the more recent of two equal margins', () => {
    const awards = awardsFor({}, { facts: [fact('old', 10, 0, 1), fact('new', 10, 0, 50), fact('x', 5, 4, 9)] });
    const blowout = find(awards, 'BLOWOUT')!;
    assert.equal(blowout.kind === 'MATCH' && blowout.matchId, 'new');
  });

  it('ignores matches nobody wrote a score for', () => {
    const awards = awardsFor({}, { facts: [fact('a', null, null), fact('b', 10, null)] });
    assert.equal(find(awards, 'BLOWOUT'), undefined);
    assert.equal(find(awards, 'NAIL_BITER'), undefined);
  });

  /*
   * Bracket scores are not checked against the winner — only a round robin's
   * are (lib/engine/round-robin.ts) — and some games are won by the lower
   * score. Measured as winner minus loser, a result typed "3-10" for the
   * winner was a margin of minus seven: smaller than any real one, so it took
   * "closest call" from the 10-9 that earned it.
   */
  it('measures a margin by its size, whichever side has the bigger number', () => {
    const awards = awardsFor(
      {},
      { facts: [fact('tight', 10, 9), fact('middling', 10, 6), fact('backwards', 3, 10), fact('wide', 10, 1)] },
    );
    const closest = find(awards, 'NAIL_BITER')!;
    const blowout = find(awards, 'BLOWOUT')!;

    assert.equal(closest.kind === 'MATCH' && closest.matchId, 'tight');
    assert.equal(blowout.kind === 'MATCH' && blowout.matchId, 'wide');
  });

  it('still finds a blowout and a closest call in a game the lower score wins', () => {
    const awards = awardsFor({}, { facts: [fact('a', 2, 9), fact('b', 4, 5), fact('c', 3, 6)] });
    const closest = find(awards, 'NAIL_BITER')!;
    const blowout = find(awards, 'BLOWOUT')!;

    assert.equal(blowout.kind === 'MATCH' && blowout.matchId, 'a');
    assert.equal(closest.kind === 'MATCH' && closest.matchId, 'b');
    // The score is printed as it was entered, winner first.
    assert.equal(blowout.citation, 'Aces beat Brews 2\u20139 at Quarters.');
  });

  it('gives no "closest" when there is only one margin to speak of', () => {
    assert.equal(find(awardsFor({}, { facts: [fact('only', 10, 4)] }), 'NAIL_BITER'), undefined);
    const level = awardsFor({}, { facts: [fact('a', 10, 4), fact('b', 8, 2)] });
    assert.equal(find(level, 'NAIL_BITER'), undefined);
    assert.notEqual(find(level, 'BLOWOUT'), undefined);
  });
});

describe('computeAwards as a whole', () => {
  it('follows the results: change a record and the award moves', () => {
    const before = awardsFor({ p8: rec(6, 2), p11: rec(5, 3) });
    assert.deepEqual(playersOf(find(before, 'DRAFT_STEAL')), ['p8']);

    // Two of p8's wins are corrected to losses.
    const after = awardsFor({ p8: rec(4, 4), p11: rec(5, 3) });
    assert.deepEqual(playersOf(find(after, 'DRAFT_STEAL')), ['p11']);
  });

  it('gives nothing but Mister Irrelevant before a match is played', () => {
    assert.deepEqual(
      awardsFor({}).map((award) => award.key),
      ['MISTER_IRRELEVANT'],
    );
  });
});
