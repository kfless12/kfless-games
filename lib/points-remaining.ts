import { MAX_PLACEMENTS, pointsForPlacement } from '@/lib/games';

/*
 * "Points still on the table": the most one team can still add from the games
 * that exist and have not been scored. SPEC.md §17.3.
 *
 * A ceiling, not a forecast, and deliberately nothing more. It does not say who
 * can still win: that would need every bracket's state, and the admin adds
 * games as the weekend goes (§4.3), so "cannot be caught" would be true only
 * until the next one appeared. The standings show the number and let people do
 * their own arithmetic.
 *
 * Pure. A game counts until it is COMPLETE, because only a completed game pays
 * (§6.5) — reopen one and its points are back on the table on the next read.
 */

export type RemainingGame = {
  id: string;
  name: string;
  format: string;
  status: string;
  entriesPerTeam: number;
  entryAggregation: string;
  pointsMatrix: unknown;
  pointsPerWin: number | null;
};

export type GameCeiling = {
  gameId: string;
  gameName: string;
  /** Null when the game has no points set yet, so there is nothing to add up. */
  max: number | null;
};

export type PointsRemaining = {
  /** The most one team can still earn across every unscored game with points set. */
  perTeamMax: number;
  games: GameCeiling[];
  /** Unscored games whose points have not been set. */
  unpriced: number;
};

/**
 * The most one team can take from one game.
 *
 * By placement (every format but round robin): a team's entries can at best
 * fill the best-paid placements, one each — first and second, for a team with
 * two entries. BEST aggregation counts only its single best entry (§6.5).
 *
 * Round robin pays per win (§6.3) and every entry plays every other once,
 * team-mates included. So a team's best case is each of its entries beating
 * every entry of every other team, plus one win from each match its own
 * entries play against each other.
 */
export function maxTeamPoints(game: RemainingGame, teamCount: number): number | null {
  const entriesPerTeam = Math.max(1, game.entriesPerTeam);
  const best = game.entryAggregation === 'BEST';

  if (game.format === 'ROUND_ROBIN') {
    if (game.pointsPerWin === null) return null;

    const totalEntries = entriesPerTeam * teamCount;
    const wins = best
      ? totalEntries - 1
      : entriesPerTeam * (totalEntries - entriesPerTeam) +
        (entriesPerTeam * (entriesPerTeam - 1)) / 2;

    return Math.max(0, wins) * game.pointsPerWin;
  }

  const values: number[] = [];
  for (let placement = 1; placement <= MAX_PLACEMENTS; placement += 1) {
    values.push(pointsForPlacement(game.pointsMatrix, placement));
  }
  values.sort((a, b) => b - a);

  const counted = values.slice(0, best ? 1 : entriesPerTeam);
  const total = counted.reduce((sum, value) => sum + value, 0);

  // A matrix that pays nothing is one nobody has filled in yet.
  return total > 0 ? total : null;
}

export function pointsStillAvailable(games: RemainingGame[], teamCount: number): PointsRemaining {
  const ceilings: GameCeiling[] = games
    .filter((game) => game.status !== 'COMPLETE')
    .map((game) => ({
      gameId: game.id,
      gameName: game.name,
      max: maxTeamPoints(game, teamCount),
    }));

  return {
    perTeamMax: ceilings.reduce((sum, game) => sum + (game.max ?? 0), 0),
    games: ceilings,
    unpriced: ceilings.filter((game) => game.max === null).length,
  };
}
