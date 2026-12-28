/*
 * How a game's matches are laid out on its page.
 *
 * The page used to list every match in bracket order, under the bracket. For
 * beer pong that is fifteen cards, and the one somebody is standing at the
 * table waiting to report sat wherever its round put it — several screens down,
 * between results already in and matches nobody can play yet. Reporting a
 * result is the most common thing anyone does on that page, so the matches that
 * can be reported go first, then what has been decided, then what is still
 * waiting on something else.
 *
 * Pure. No database, no request context.
 */

export type ViewMatch = {
  id: string;
  bracket: string;
  round: number;
  slot: number;
  status: string;
  /** The admin's manual queue override. Lower is earlier; null is none. */
  queuePosition: number | null;
  completedAt: Date | null;
  /** How many of the match's sides hold an entry. */
  filledSides: number;
  totalSides: number;
};

export type MatchGroups<T> = {
  /** Both sides known and no result yet, in the order they will be played. */
  playNow: T[];
  /** Decided, most recently decided first. */
  results: T[];
  /** Waiting on an earlier result, in bracket order. */
  waiting: T[];
};

const BRACKET_ORDER = ['WINNERS', 'LOSERS', 'GRAND_FINAL', 'RR', 'HEAT'];

function bracketRank(bracket: string): number {
  const index = BRACKET_ORDER.indexOf(bracket);
  return index === -1 ? BRACKET_ORDER.length : index;
}

/**
 * The grand-final reset before it is known to be needed. It only happens if the
 * losers-bracket side wins the grand final (SPEC.md §6.1), so until then it is
 * not a match anybody is waiting for.
 */
export function isDormantReset(match: ViewMatch): boolean {
  return (
    match.bracket === 'GRAND_FINAL' &&
    match.round === 2 &&
    match.status !== 'COMPLETE' &&
    match.filledSides === 0
  );
}

/**
 * A bye: completed at generation time with one side (SPEC.md §6.1). Nobody
 * played it, so it is neither a result to look up nor a match to count.
 */
export function isBye(match: ViewMatch): boolean {
  return match.status === 'COMPLETE' && match.filledSides < 2;
}

function isPlayable(match: ViewMatch): boolean {
  return match.status !== 'COMPLETE' && match.filledSides === match.totalSides && match.totalSides > 0;
}

/** Under way first, then the station's queue order: bumps, round, slot. */
function comparePlayOrder(a: ViewMatch, b: ViewMatch): number {
  const liveA = a.status === 'IN_PROGRESS' ? 0 : 1;
  const liveB = b.status === 'IN_PROGRESS' ? 0 : 1;
  if (liveA !== liveB) return liveA - liveB;

  const positionA = a.queuePosition ?? Number.MAX_SAFE_INTEGER;
  const positionB = b.queuePosition ?? Number.MAX_SAFE_INTEGER;
  if (positionA !== positionB) return positionA - positionB;

  return compareBracketOrder(a, b);
}

function compareBracketOrder(a: ViewMatch, b: ViewMatch): number {
  // Round before bracket, so a double elimination reads the way it is played:
  // winners round 1, losers round 1, winners round 2 — not all of the winners
  // bracket and then all of the losers.
  if (a.round !== b.round) return a.round - b.round;
  if (a.bracket !== b.bracket) return bracketRank(a.bracket) - bracketRank(b.bracket);
  return a.slot - b.slot || a.id.localeCompare(b.id);
}

function compareNewestFirst(a: ViewMatch, b: ViewMatch): number {
  const timeA = a.completedAt?.getTime() ?? 0;
  const timeB = b.completedAt?.getTime() ?? 0;
  if (timeA !== timeB) return timeB - timeA;
  // Same instant (a script, or a seed): fall back to something stable.
  return compareBracketOrder(b, a);
}

export function groupMatches<T extends ViewMatch>(matches: T[]): MatchGroups<T> {
  const playNow: T[] = [];
  const results: T[] = [];
  const waiting: T[] = [];

  for (const match of matches) {
    if (isPlayable(match)) {
      playNow.push(match);
    } else if (match.status === 'COMPLETE') {
      if (!isBye(match)) results.push(match);
    } else {
      waiting.push(match);
    }
  }

  return {
    playNow: playNow.sort(comparePlayOrder),
    results: results.sort(compareNewestFirst),
    waiting: waiting.sort((a, b) => {
      // The dormant reset goes last whatever its round says: it may never be played.
      const dormantA = isDormantReset(a) ? 1 : 0;
      const dormantB = isDormantReset(b) ? 1 : 0;
      if (dormantA !== dormantB) return dormantA - dormantB;
      if (a.bracket !== b.bracket) return bracketRank(a.bracket) - bracketRank(b.bracket);
      return a.round - b.round || a.slot - b.slot;
    }),
  };
}

/**
 * Matches that count towards "N of M played".
 *
 * Everything except a reset that has not been called for — a finished double
 * elimination reading "14/15 played" looks like a game with one match to go —
 * and byes, which nobody plays.
 */
export function countPlayable(matches: ViewMatch[]): { played: number; total: number } {
  const counted = matches.filter((match) => !isDormantReset(match) && !isBye(match));
  return {
    played: counted.filter((match) => match.status === 'COMPLETE').length,
    total: counted.length,
  };
}

/** The element id of one match's card on its game page. */
export function matchAnchorId(matchId: string): string {
  return `match-${matchId}`;
}

/**
 * A link that lands on one match rather than on the top of its game.
 *
 * The hash scrolls to the card. The query parameter is what tells the server
 * which card to render with its report form open — a hash never reaches the
 * server, and by the time client code could read it the page has already been
 * drawn closed. A match id is not a credential, so SPEC.md §3.4's rule about
 * query strings does not apply to it.
 */
export function matchHref(gameId: string, matchId: string): string {
  return `/games/${gameId}?match=${matchId}#${matchAnchorId(matchId)}`;
}

/**
 * What to call a match on its card: "Winners round 1", "Losers final",
 * "Grand final", "Round 2".
 *
 * `lastRound` is the highest round in that match's own bracket, which is what
 * makes a round the final. A single elimination has only a winners bracket, so
 * its last round is simply "Final".
 */
export function matchTitle(input: {
  bracket: string;
  round: number;
  lastRound: number;
  singleElimination: boolean;
}): string {
  const { bracket, round, lastRound, singleElimination } = input;

  switch (bracket) {
    case 'GRAND_FINAL':
      return round === 2 ? 'Grand final reset' : 'Grand final';
    case 'WINNERS':
      if (round === lastRound) return singleElimination ? 'Final' : 'Winners final';
      return singleElimination ? `Round ${round}` : `Winners round ${round}`;
    case 'LOSERS':
      return round === lastRound ? 'Losers final' : `Losers round ${round}`;
    case 'RR':
      return `Round ${round}`;
    case 'HEAT':
      return 'Heat';
    default:
      return `${bracket} round ${round}`;
  }
}
