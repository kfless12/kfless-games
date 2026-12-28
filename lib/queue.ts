/*
 * The queue derives itself. SPEC.md §7.1.
 *
 * "The admin must not have to drag matches around for three days" — so nothing
 * here is stored ordering except the one manual override (queue_position). Feed
 * it the match rows and it produces each station's now playing / on deck / in
 * the hole, which means submitting a result advances the queue with no extra
 * work: the completed match drops out and newly-READY matches appear.
 *
 * Pure. No database, no request context.
 */

export type MatchStatus = 'PENDING' | 'READY' | 'IN_PROGRESS' | 'COMPLETE';

export type QueueSide = {
  entryId: string | null;
  label: string | null;
  /** The short preview form — see lib/entries.ts and SPEC.md §7.4. */
  shortLabel: string | null;
  teamId: string | null;
  teamName: string | null;
  teamColor: string | null;
  /** Players the captain assigned to this entry. Empty when unassigned (§4.4). */
  playerIds: string[];
};

export type QueueMatch = {
  id: string;
  gameId: string;
  gameName: string;
  /** games.format, so a single elimination is not described as a "winners" bracket. */
  gameFormat: string;
  gameSortOrder: number;
  /** Copied from the game when the tournament was generated. */
  station: string | null;
  bracket: string;
  round: number;
  slot: number;
  status: MatchStatus;
  /** The manual override. Lower sorts earlier; null means "no override". */
  queuePosition: number | null;
  /** True when one entry is the whole team — games.entries_per_team === 1. */
  wholeTeamGame: boolean;
  sides: QueueSide[];
};

/** Matches from a game with no station still have to be visible somewhere. */
export const UNASSIGNED_STATION = 'No station set';

export type QueueSlotName = 'NOW_PLAYING' | 'ON_DECK' | 'IN_THE_HOLE';

export type StationQueue = {
  station: string;
  /** True when this is the bucket for games with no station configured. */
  unassigned: boolean;
  nowPlaying: QueueMatch | null;
  onDeck: QueueMatch | null;
  inTheHole: QueueMatch | null;
  /** Everything after in-the-hole, in order. */
  waiting: QueueMatch[];
};

/** Only these can be in the queue. SPEC.md §6.1: only READY matches queue. */
function isQueueable(match: QueueMatch): boolean {
  return match.status === 'READY' || match.status === 'IN_PROGRESS';
}

export function stationNameOf(match: QueueMatch): string {
  const trimmed = match.station?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : UNASSIGNED_STATION;
}

/**
 * SPEC.md §7.1: "ordered by round then slot", with the manual override first.
 *
 * The game is only a final tiebreak, so two games sharing one station interleave
 * by round exactly as the spec describes rather than being grouped by game.
 */
export function compareQueueOrder(a: QueueMatch, b: QueueMatch): number {
  const positionA = a.queuePosition ?? Number.MAX_SAFE_INTEGER;
  const positionB = b.queuePosition ?? Number.MAX_SAFE_INTEGER;
  if (positionA !== positionB) return positionA - positionB;

  if (a.round !== b.round) return a.round - b.round;
  if (a.slot !== b.slot) return a.slot - b.slot;

  if (a.gameSortOrder !== b.gameSortOrder) return a.gameSortOrder - b.gameSortOrder;
  return a.gameName.localeCompare(b.gameName) || a.id.localeCompare(b.id);
}

export function buildStationQueues(matches: QueueMatch[]): StationQueue[] {
  const byStation = new Map<string, QueueMatch[]>();

  for (const match of matches) {
    if (!isQueueable(match)) continue;
    const station = stationNameOf(match);
    byStation.set(station, [...(byStation.get(station) ?? []), match]);
  }

  const queues: StationQueue[] = [];

  for (const [station, stationMatches] of byStation) {
    const ordered = [...stationMatches].sort(compareQueueOrder);

    /*
     * NOW_PLAYING is whatever the admin has actually started, not simply the
     * first in line — SPEC.md §7.1 has it appear "once the admin taps start".
     * A started match stays at the front even if a bump would otherwise
     * reorder around it, because people are stood at the table playing it.
     */
    const playing = ordered.find((match) => match.status === 'IN_PROGRESS') ?? null;
    const rest = ordered.filter((match) => match.id !== playing?.id);

    queues.push({
      station,
      unassigned: station === UNASSIGNED_STATION,
      nowPlaying: playing,
      onDeck: rest[0] ?? null,
      inTheHole: rest[1] ?? null,
      waiting: rest.slice(2),
    });
  }

  // Stations alphabetical, with the unassigned bucket last so it never pushes a
  // real station off the top of the screen.
  return queues.sort((a, b) => {
    if (a.unassigned !== b.unassigned) return a.unassigned ? 1 : -1;
    return a.station.localeCompare(b.station);
  });
}

// ---------------------------------------------------------------------------
// "You're up" — SPEC.md §7.2
// ---------------------------------------------------------------------------

export type YoureUp = {
  match: QueueMatch;
  slot: QueueSlotName;
  station: string;
};

/** Who the queue is talking to. */
export type QueueViewer = { personId: string; teamId: string | null };

/**
 * Whether this match is the viewer's to show up for. SPEC.md §7.4.
 *
 * Not "is my team in it" any more. In beer pong a team fields two pairs, so
 * telling all four or five players "you're up" every time either pair is called
 * is three false alarms out of four, and a banner that is usually wrong is a
 * banner people stop reading.
 *
 * Two deliberate widenings back out:
 *
 * - A whole-team game pings the whole team, because everyone really is playing.
 * - An entry with nobody assigned pings the whole team, because assignment is
 *   optional (§4.4) and the alternative is telling nobody at all.
 */
export function isViewersMatch(match: QueueMatch, viewer: QueueViewer | null): boolean {
  return match.sides.some((side) => isViewersSide(match, side, viewer));
}

/**
 * Whether one side of a match is the viewer's — the rule above, per side, so a
 * list can mark "that one is you" on the same terms the banner uses to say
 * "you're up". Marking every side that belongs to the viewer's team told a
 * whole beer pong team that each of its pairs was theirs.
 */
export function isViewersSide(
  match: QueueMatch,
  side: QueueSide,
  viewer: QueueViewer | null,
): boolean {
  if (!viewer) return false;
  if (side.playerIds.includes(viewer.personId)) return true;

  if (side.teamId !== null && side.teamId === viewer.teamId) {
    return match.wholeTeamGame || side.playerIds.length === 0;
  }

  return false;
}

/**
 * A match on one line: "T1 Kevin/Jake v T2-B".
 *
 * A heat is everyone at once, and listing four team names wraps to three lines
 * in a banner meant to be read at a glance, so a heat with more than two sides
 * just says how many are in it.
 */
export function describeSides(match: QueueMatch, form: 'short' | 'full' = 'short'): string {
  if (match.bracket === 'HEAT' && match.sides.length > 2) {
    return `All ${match.sides.length} ${match.wholeTeamGame ? 'teams' : 'entries'}`;
  }

  return match.sides
    .map((side) => (form === 'full' ? side.label : side.shortLabel) ?? 'TBC')
    .join(' v ');
}

/**
 * SPEC.md §7.1: starting a match is open to the admin or any team captain.
 *
 * Widened from "a captain playing in this match" — a captain standing at the
 * table can get the next game going without hunting for whoever is in it, and
 * the queue already refuses to start anything but the on-deck match at a free
 * station, so this cannot reorder anyone's game. Players are deliberately not
 * included: starting affects the station everyone else is queued behind.
 */
export function authorizeQueueStart(actor: { role: string } | null): {
  allowed: boolean;
  reason?: string;
} {
  if (!actor) return { allowed: false, reason: 'Sign in first.' };
  if (actor.role === 'ADMIN' || actor.role === 'CAPTAIN') return { allowed: true };
  return { allowed: false, reason: 'Only the admin or a team captain can start a match.' };
}

/**
 * Every place the team is now playing or on deck. SPEC.md §7.2 wants a banner
 * with the station name; a team with two entries can genuinely be up at two
 * stations at once, so this returns a list rather than one hit.
 *
 * In the hole is deliberately excluded — the banner is for "go now", and firing
 * it three matches out would train people to ignore it.
 */
export function findYoureUp(queues: StationQueue[], viewer: QueueViewer | null): YoureUp[] {
  if (!viewer) return [];

  const hits: YoureUp[] = [];

  for (const queue of queues) {
    for (const [slot, match] of [
      ['NOW_PLAYING', queue.nowPlaying],
      ['ON_DECK', queue.onDeck],
    ] as const) {
      if (match && isViewersMatch(match, viewer)) {
        hits.push({ match, slot, station: queue.station });
      }
    }
  }

  // What is on now leads, wherever its station sorts. Stations are alphabetical,
  // so the one match actually under way could be the last line of the banner,
  // under three that are only next. Array.sort is stable, so station order
  // holds within each group.
  return hits.sort(
    (a, b) => (a.slot === 'NOW_PLAYING' ? 0 : 1) - (b.slot === 'NOW_PLAYING' ? 0 : 1),
  );
}

/**
 * The team's upcoming matches, across every game and day. SPEC.md §7.2.
 *
 * Only queueable matches: a PENDING bracket match has empty slots, so nobody
 * knows yet whether this team is in it.
 */
export function findMyMatches(
  matches: QueueMatch[],
  viewer: QueueViewer | null,
): QueueMatch[] {
  if (!viewer) return [];
  return matches
    .filter((match) => isQueueable(match) && isViewersMatch(match, viewer))
    .sort(compareQueueOrder);
}

/**
 * The queue_position to give a match so it jumps the queue at its station.
 *
 * One below the lowest in use, so a later bump goes in front of an earlier one
 * rather than tying with it.
 */
export function bumpPositionFor(stationMatches: QueueMatch[]): number {
  const positions = stationMatches
    .map((match) => match.queuePosition)
    .filter((position): position is number => position !== null);

  if (positions.length === 0) return -1;
  return Math.min(...positions) - 1;
}

/**
 * Whether a match may be started right now.
 *
 * Only the match on deck can be started, and only when nothing is already under
 * way at that station. SPEC.md §7.1 has NOW_PLAYING as "the first match at each
 * station" — without this, tapping start on something three deep would promote
 * it past other teams' games, which is exactly what the admin-only bump exists
 * to control. A station is also one physical table, so two matches cannot be
 * under way at once.
 *
 * To play something out of order: bump it, then start it. That path is audited.
 */
export function startableMatchIds(queues: StationQueue[]): string[] {
  const ids: string[] = [];

  for (const queue of queues) {
    if (queue.nowPlaying) continue; // that table is busy
    if (queue.onDeck) ids.push(queue.onDeck.id);
  }

  return ids;
}

/** Why a start was refused, or null when it is allowed. */
export function explainStartRefusal(
  queues: StationQueue[],
  matchId: string,
): string | null {
  const queue = queues.find(
    (candidate) =>
      candidate.nowPlaying?.id === matchId ||
      candidate.onDeck?.id === matchId ||
      candidate.inTheHole?.id === matchId ||
      candidate.waiting.some((match) => match.id === matchId),
  );

  if (!queue) return 'That match is not in the queue.';
  if (queue.nowPlaying?.id === matchId) return 'That match is already under way.';
  if (queue.nowPlaying) {
    return `${describeSides(queue.nowPlaying, 'full')} is still on at ${queue.station}.`;
  }
  if (queue.onDeck?.id === matchId) return null;

  return `That match is not next at ${queue.station}. Bump it first if it needs to jump the queue.`;
}
