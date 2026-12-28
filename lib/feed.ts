import { isDecided, isHeat, winnerAndLoser, type MatchFact } from '@/lib/match-facts';

/*
 * "What just happened": the newest results, for the dashboard and the big
 * screen. Derived from the match rows on every read — there is no feed table,
 * so an undone result simply is not in it the next time anyone looks.
 */

export type FeedItem = {
  matchId: string;
  gameId: string;
  gameName: string;
  /** A heat has no card of its own on the game page, so it links to the game. */
  kind: 'MATCH' | 'HEAT';
  winnerLabel: string;
  winnerColor: string;
  /** Null for a heat, where there is a field rather than one loser. */
  loserLabel: string | null;
  /** "10–4", winner first. Null when no scores were entered — they are optional. */
  score: string | null;
  completedAt: Date | null;
};

function toItem(fact: MatchFact): FeedItem | null {
  if (isHeat(fact)) {
    const first = fact.sides.find((side) => side.rank === 1);
    if (!first) return null;
    return {
      matchId: fact.matchId,
      gameId: fact.gameId,
      gameName: fact.gameName,
      kind: 'HEAT',
      winnerLabel: first.label,
      winnerColor: first.teamColor,
      loserLabel: null,
      score: null,
      completedAt: fact.completedAt,
    };
  }

  // Byes and half-recorded matches are not news.
  if (!isDecided(fact)) return null;

  const { winner, loser } = winnerAndLoser(fact);
  return {
    matchId: fact.matchId,
    gameId: fact.gameId,
    gameName: fact.gameName,
    kind: 'MATCH',
    winnerLabel: winner.label,
    winnerColor: winner.teamColor,
    loserLabel: loser.label,
    score:
      winner.score !== null && loser.score !== null ? `${winner.score}\u2013${loser.score}` : null,
    completedAt: fact.completedAt,
  };
}

/** Newest first, at most `limit`. */
export function buildFeed(facts: MatchFact[], limit: number): FeedItem[] {
  return facts
    .map(toItem)
    .filter((item): item is FeedItem => item !== null)
    .sort((a, b) => {
      const timeA = a.completedAt?.getTime() ?? 0;
      const timeB = b.completedAt?.getTime() ?? 0;
      // Same instant (a script, or a seed): something stable, so a poll never
      // reshuffles the list under anyone's eyes.
      return timeB - timeA || b.matchId.localeCompare(a.matchId);
    })
    .slice(0, Math.max(0, limit));
}

/** "Team Two — A beat Team One — B", or "Team One won the heat". */
export function feedHeadline(item: FeedItem): string {
  return item.kind === 'HEAT'
    ? `${item.winnerLabel} won the heat`
    : `${item.winnerLabel} beat ${item.loserLabel}`;
}

/**
 * "3 min ago". Coarse on purpose: the page it is on refreshes every ten
 * seconds, and a counter of seconds would be the only thing on it that moved.
 */
export function timeAgo(then: Date | null, now: Date): string | null {
  if (then === null) return null;

  const seconds = Math.floor((now.getTime() - then.getTime()) / 1000);
  // A clock a little ahead of the database's must not read "in 4 seconds".
  if (seconds < 60) return 'just now';

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;

  const days = Math.floor(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}
