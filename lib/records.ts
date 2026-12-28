import { isDecided, winnerAndLoser, type FactSide, type MatchFact } from '@/lib/match-facts';

/*
 * Each player's win-loss record, and how it compares with the card they wrote
 * about themselves.
 *
 * For fun, and one-way: this READS results and the self-reported ratings to
 * make a joke of the gap between them. Nothing here is an input to scoring,
 * seeding or matchmaking, and nothing may become one — CLAUDE.md invariant 7.
 * The record is derived from match rows on every read, so an undone result
 * takes its win back with it (SPEC.md §2).
 */

export type RosterPlayer = { id: string; teamId: string | null };

export type PlayerRecord = { wins: number; losses: number };

/**
 * Who a side's result belongs to.
 *
 * - The captain named players for this entry: those players, and only those.
 *   In beer pong a team fields two pairs, and the pair that lost should not
 *   hand a loss to the pair that did not play.
 * - Nobody named, in a whole-team game: everyone on the team. Nothing reads a
 *   lineup there (SPEC.md §4.4), because the whole team is the entry.
 * - Nobody named, in a game with several entries per team: nobody. The app does
 *   not know which of them played, and guessing would hand out records at
 *   random.
 */
function credited(
  side: FactSide,
  wholeTeamGame: boolean,
  rosterByTeam: Map<string, string[]>,
): string[] {
  if (side.playerIds.length > 0) return [...new Set(side.playerIds)];
  if (wholeTeamGame) return rosterByTeam.get(side.teamId) ?? [];
  return [];
}

export function playerRecords(
  facts: MatchFact[],
  roster: RosterPlayer[],
): Map<string, PlayerRecord> {
  const rosterByTeam = new Map<string, string[]>();
  for (const player of roster) {
    if (player.teamId === null) continue;
    rosterByTeam.set(player.teamId, [...(rosterByTeam.get(player.teamId) ?? []), player.id]);
  }

  const records = new Map<string, PlayerRecord>();
  const bump = (playerId: string, key: keyof PlayerRecord) => {
    const record = records.get(playerId) ?? { wins: 0, losses: 0 };
    record[key] += 1;
    records.set(playerId, record);
  };

  for (const fact of facts) {
    if (!isDecided(fact)) continue;
    const { winner, loser } = winnerAndLoser(fact);
    for (const playerId of credited(winner, fact.wholeTeamGame, rosterByTeam)) bump(playerId, 'wins');
    for (const playerId of credited(loser, fact.wholeTeamGame, rosterByTeam)) bump(playerId, 'losses');
  }

  return records;
}

export function gamesPlayed(record: PlayerRecord): number {
  return record.wins + record.losses;
}

/** 0-100, or null before a first decided match. */
export function winPercent(record: PlayerRecord): number | null {
  const played = gamesPlayed(record);
  return played === 0 ? null : Math.round((record.wins / played) * 100);
}

// ---------------------------------------------------------------------------
// Scouting report vs reality
// ---------------------------------------------------------------------------

/** Fewer matches than this and the comparison is noise, so none is made. */
export const VERDICT_MIN_GAMES = 3;

/**
 * How far the self-rating has to sit from the win percentage before it is worth
 * a name. Both are on a 0-100 scale, so this is 25 points of daylight.
 */
export const VERDICT_GAP = 25;

export type ScoutingVerdict =
  /** No ratings on the card, so there is nothing to hold them to. */
  | { kind: 'UNRATED' }
  | { kind: 'TOO_EARLY'; played: number }
  | {
      kind: 'OVERSOLD' | 'SANDBAGGER' | 'AS_ADVERTISED';
      overall: number;
      winPercent: number;
      /** overall minus win percentage. Positive: talked a bigger game. */
      gap: number;
    };

export function scoutingVerdict(overall: number | null, record: PlayerRecord): ScoutingVerdict {
  if (overall === null) return { kind: 'UNRATED' };

  const played = gamesPlayed(record);
  const percent = winPercent(record);
  if (played < VERDICT_MIN_GAMES || percent === null) return { kind: 'TOO_EARLY', played };

  const gap = overall - percent;
  const kind = gap >= VERDICT_GAP ? 'OVERSOLD' : gap <= -VERDICT_GAP ? 'SANDBAGGER' : 'AS_ADVERTISED';
  return { kind, overall, winPercent: percent, gap };
}

export const VERDICT_LABELS: Record<'OVERSOLD' | 'SANDBAGGER' | 'AS_ADVERTISED', string> = {
  OVERSOLD: 'Oversold',
  SANDBAGGER: 'Sandbagger',
  AS_ADVERTISED: 'As advertised',
};

export const VERDICT_LINES: Record<'OVERSOLD' | 'SANDBAGGER' | 'AS_ADVERTISED', string> = {
  OVERSOLD: 'Talked a bigger game than they played.',
  SANDBAGGER: 'Much better than they let on.',
  AS_ADVERTISED: 'About what the card promised.',
};
