/*
 * What happened in a finished match, in the one shape the results feed, the
 * player records and the awards all read.
 *
 * Pure types and predicates. lib/match-facts-db.ts fills them from Postgres;
 * nothing here is stored, so an undone or corrected result changes every one of
 * those the next time the page is read (SPEC.md §2).
 */

export type FactSide = {
  entryId: string;
  teamId: string;
  teamName: string;
  teamColor: string;
  /** The full label from the team's current name — lib/entries.ts. */
  label: string;
  /** Who the captain put in this entry. Empty when nobody was assigned (§4.4). */
  playerIds: string[];
  isWinner: boolean | null;
  score: number | null;
  /** Finishing position in a free-for-all heat; null in a head-to-head match. */
  rank: number | null;
};

export type MatchFact = {
  matchId: string;
  gameId: string;
  gameName: string;
  /** games.format */
  gameFormat: string;
  /** matches.bracket: WINNERS, LOSERS, GRAND_FINAL, RR or HEAT. */
  bracket: string;
  /** One entry is the whole team — games.entries_per_team === 1. */
  wholeTeamGame: boolean;
  completedAt: Date | null;
  /** Only sides that have an entry. A bye therefore has one. */
  sides: FactSide[];
};

export function isHeat(fact: MatchFact): boolean {
  return fact.bracket === 'HEAT';
}

/**
 * A head-to-head match two entries actually played, with one of them the
 * winner. Excludes byes (one side, completed when the bracket was built —
 * SPEC.md §6.1), heats, and anything half-recorded.
 */
export function isDecided(fact: MatchFact): boolean {
  if (isHeat(fact)) return false;
  if (fact.sides.length !== 2) return false;
  return fact.sides.filter((side) => side.isWinner === true).length === 1;
}

/** The two sides of a decided match. Call only after isDecided(). */
export function winnerAndLoser(fact: MatchFact): { winner: FactSide; loser: FactSide } {
  const [first, second] = fact.sides;
  return first.isWinner === true
    ? { winner: first, loser: second }
    : { winner: second, loser: first };
}
