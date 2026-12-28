import { asc, eq, sql } from 'drizzle-orm';
import Link from 'next/link';

import { requireIdentity } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { games, matchParticipants, matches } from '@/lib/db/schema';
import { countPlayable, type ViewMatch } from '@/lib/game-view';
import { FORMAT_LABELS, type GameFormat, type GameStatus, STATUS_LABELS } from '@/lib/games';
import { EmptyState, PageHeader, SectionHeading } from '@/app/ui';

export const dynamic = 'force-dynamic';

/**
 * Every game, each one a link to its bracket or table. Its own nav slot per
 * SPEC.md §11; standings moved to /standings. Credential required (§3.4).
 */
export default async function GamesPage() {
  const db = getDb();

  const identity = await requireIdentity();

  const [gameRows, matchRows] = await Promise.all([
    db.select().from(games).orderBy(asc(games.sortOrder), asc(games.name)),
    /*
     * One row per match with how many of its sides are filled, so the count can
     * leave out a grand-final reset nobody needed and byes nobody played
     * (lib/game-view.ts). A plain count(*) made a finished beer pong bracket
     * read "14/15 played".
     */
    db
      .select({
        id: matches.id,
        gameId: matches.gameId,
        bracket: matches.bracket,
        round: matches.round,
        slot: matches.slot,
        status: matches.status,
        queuePosition: matches.queuePosition,
        completedAt: matches.completedAt,
        filledSides: sql<number>`count(${matchParticipants.entryId})::int`,
        totalSides: sql<number>`count(${matchParticipants.id})::int`,
      })
      .from(matches)
      .leftJoin(matchParticipants, eq(matchParticipants.matchId, matches.id))
      .groupBy(matches.id),
  ]);

  const matchesByGame = new Map<string, ViewMatch[]>();
  for (const row of matchRows) {
    matchesByGame.set(row.gameId, [...(matchesByGame.get(row.gameId) ?? []), row]);
  }

  // Grouped by day so three days of games do not read as one long list.
  const days = [...new Set(gameRows.map((game) => game.scheduledDay))].sort((a, b) => {
    if (a === null) return 1;
    if (b === null) return -1;
    return a - b;
  });

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-6 px-4 py-6">
      <PageHeader
        eyebrow="Every event"
        title="Games"
        action={
          <Link href="/" className="btn btn-quiet">
            Home
          </Link>
        }
      />

      {gameRows.length === 0 ? (
        <EmptyState>No games yet. An admin adds them as the weekend goes.</EmptyState>
      ) : (
        days.map((day) => (
          <section key={day ?? 'unscheduled'} className="flex flex-col gap-3">
            <SectionHeading title={day === null ? 'Not scheduled' : `Day ${day}`} />
            <ul className="flex flex-col gap-2">
              {gameRows
                .filter((game) => game.scheduledDay === day)
                .map((game) => {
                  const built = matchesByGame.get(game.id);
                  const counts = built ? countPlayable(built) : null;
                  const live = game.status === 'ACTIVE';
                  return (
                    <li key={game.id}>
                      <Link
                        href={`/games/${game.id}`}
                        className={`flex flex-col gap-1 ${live ? 'card' : 'card-quiet'}`}
                      >
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-lg font-black underline">{game.name}</span>
                          <span className={`chip ${live ? 'chip-amber' : 'chip-quiet'}`}>
                            {STATUS_LABELS[game.status as GameStatus]}
                          </span>
                        </span>
                        <span className="flex flex-wrap gap-1.5">
                          <span className="chip chip-quiet">
                            {FORMAT_LABELS[game.format as GameFormat]}
                          </span>
                          {game.station && <span className="chip chip-quiet">{game.station}</span>}
                          {game.spansMultipleDays && (
                            <span className="chip chip-quiet">spans days</span>
                          )}
                          {counts && counts.total > 0 && (
                            <span className="chip chip-quiet">
                              {counts.played}/{counts.total} played
                            </span>
                          )}
                        </span>
                      </Link>
                    </li>
                  );
                })}
            </ul>
          </section>
        ))
      )}

      {identity?.role === 'ADMIN' && (
        <Link href="/admin/games" className="btn w-full">
          Manage games
        </Link>
      )}
    </main>
  );
}
