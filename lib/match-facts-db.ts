import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';

import { type Db, getDb } from '@/lib/db';
import { entries, games, matchParticipants, matches, teams } from '@/lib/db/schema';
import { fullEntryLabel } from '@/lib/entries';
import type { FactSide, MatchFact } from '@/lib/match-facts';

/**
 * Finished matches that somebody actually played, newest first, with who was
 * in them.
 *
 * `limit` is for the results feed, which shows a handful and is on the page
 * every phone polls: it reads the newest few rows through the completed_at
 * ordering rather than the whole weekend. Records and awards pass no limit —
 * they need every match, and a whole event is well under a hundred.
 *
 * Byes are left out here, in the query, not afterwards. A bye is a finished
 * match with one side, stamped with the moment its bracket was built
 * (SPEC.md §6.1), so a bracket of twelve entries puts four of them at the top
 * of "the newest finished matches" the instant it is scheduled. Filtered after
 * the LIMIT, they took the places of real results and the feed went short, or
 * empty, until enough new results pushed them down.
 *
 * Two queries, on the caller's handle (lib/db/index.ts).
 */
export async function loadMatchFacts(
  db: Db = getDb(),
  options: { limit?: number } = {},
): Promise<MatchFact[]> {
  const base = db
    .select({
      matchId: matches.id,
      gameId: matches.gameId,
      gameName: games.name,
      gameFormat: games.format,
      bracket: matches.bracket,
      entriesPerTeam: games.entriesPerTeam,
      completedAt: matches.completedAt,
    })
    .from(matches)
    .innerJoin(games, eq(games.id, matches.gameId))
    .where(
      and(
        eq(matches.status, 'COMPLETE'),
        // A game the admin has taken back to DRAFT is not part of the event.
        ne(games.status, 'DRAFT'),
        // At least two sides with an entry in them: played, not a bye.
        sql`(
          select count(*) from ${matchParticipants}
          where ${matchParticipants.matchId} = ${matches.id}
            and ${matchParticipants.entryId} is not null
        ) >= 2`,
      ),
    )
    // The id is only there to make the order total: a script or a seed can
    // complete several matches in the same instant.
    .orderBy(sql`${matches.completedAt} desc nulls last`, desc(matches.id));

  const rows = options.limit === undefined ? await base : await base.limit(options.limit);
  if (rows.length === 0) return [];

  const sideRows = await db
    .select({
      matchId: matchParticipants.matchId,
      entryId: entries.id,
      label: entries.label,
      playerIds: entries.playerIds,
      teamId: teams.id,
      teamName: teams.name,
      teamColor: teams.colorHex,
      isWinner: matchParticipants.isWinner,
      score: matchParticipants.score,
      rank: matchParticipants.rank,
    })
    .from(matchParticipants)
    // Inner joins: a side with no entry is an empty bracket slot, not a side.
    .innerJoin(entries, eq(entries.id, matchParticipants.entryId))
    .innerJoin(teams, eq(teams.id, entries.teamId))
    .where(inArray(matchParticipants.matchId, rows.map((row) => row.matchId)))
    .orderBy(asc(matchParticipants.slot));

  const wholeTeamByMatch = new Map(rows.map((row) => [row.matchId, row.entriesPerTeam === 1]));

  const sidesByMatch = new Map<string, FactSide[]>();
  for (const side of sideRows) {
    const wholeTeam = wholeTeamByMatch.get(side.matchId) ?? false;
    sidesByMatch.set(side.matchId, [
      ...(sidesByMatch.get(side.matchId) ?? []),
      {
        entryId: side.entryId,
        teamId: side.teamId,
        teamName: side.teamName,
        teamColor: side.teamColor,
        label: fullEntryLabel({ label: side.label, teamName: side.teamName }, wholeTeam),
        playerIds: side.playerIds ?? [],
        isWinner: side.isWinner,
        score: side.score,
        rank: side.rank,
      },
    ]);
  }

  return rows.map((row) => ({
    matchId: row.matchId,
    gameId: row.gameId,
    gameName: row.gameName,
    gameFormat: row.gameFormat,
    bracket: row.bracket,
    wholeTeamGame: row.entriesPerTeam === 1,
    completedAt: row.completedAt,
    sides: sidesByMatch.get(row.matchId) ?? [],
  }));
}
