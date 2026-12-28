import Link from 'next/link';

import { Poller } from '@/app/poller';
import { isAdmin, requireIdentity } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { standingsOverrides } from '@/lib/db/schema';
import { loadHeadToHead, loadScoringData } from '@/lib/engine/submit';
import { pointsStillAvailable, type RemainingGame } from '@/lib/points-remaining';
import { buildLeaderboard, type ScoringGame } from '@/lib/scoring';
import { EmptyState, PageHeader, PlacementBadge, SectionHeading, TeamMark } from '@/app/ui';

import { OverrideForm } from './override-form';

export const dynamic = 'force-dynamic';

/**
 * Standings. Its own nav slot per SPEC.md §11 — split from the games list,
 * because "who is winning" and "what is being played" are different questions
 * and stacking both under one tab buried the games. Credential required
 * (§3.4) — the table carries team and player names.
 *
 * Every team is a link through to its profile and roster.
 */
export default async function StandingsPage() {
  const identity = await requireIdentity();

  const db = getDb();

  // One handle for all three reads — see lib/db/index.ts.
  const [scoring, headToHead, overrides] = await Promise.all([
    loadScoringData(db),
    loadHeadToHead(db),
    db.select().from(standingsOverrides),
  ]);

  const leaderboard = buildLeaderboard({
    teams: scoring.teams,
    games: scoring.games as unknown as ScoringGame[],
    entries: scoring.entries,
    results: scoring.results,
    headToHead,
    overrides: overrides.map((row) => ({
      teamId: row.teamId,
      priority: row.priority,
      reason: row.reason,
    })),
  });

  const scoredGames = scoring.games.filter((game) => game.status === 'COMPLETE').length;

  // SPEC.md §17.3. A ceiling per team from the games not yet scored.
  const remaining = pointsStillAvailable(
    scoring.games as unknown as RemainingGame[],
    scoring.teams.length,
  );
  const leaderPoints = leaderboard[0]?.totalPoints ?? 0;

  /*
   * For the admin's tie-break panel: who is level on the first three
   * tie-breakers right now. Head-to-head may still separate them, so this is
   * context, not a verdict — the same grouping buildLeaderboard uses.
   */
  const byKey = new Map<string, string[]>();
  for (const row of leaderboard) {
    const key = `${row.totalPoints}|${row.firsts}|${row.seconds}`;
    byKey.set(key, [...(byKey.get(key) ?? []), row.teamName]);
  }
  const levelGroups = [...byKey.values()].filter((group) => group.length > 1);

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-6 px-4 py-6">
      <PageHeader
        eyebrow="Who is winning"
        title="Standings"
        action={
          <Link href="/" className="btn btn-quiet">
            Home
          </Link>
        }
      />

      {/*
        Slow, because the table only moves when a game is scored — but it does
        have to move by itself. This is the page that gets left open on a
        tablet or put up on a TV, and one that needs a reload to show the new
        leader is a scoreboard that is wrong.
      */}
      <Poller intervalMs={30_000} />

      <section className="flex flex-col gap-3">
        <SectionHeading
          title="Leaderboard"
          aside={
            <span className="text-sm text-muted">
              {scoredGames === 0
                ? 'nothing scored yet'
                : `${scoredGames} game${scoredGames === 1 ? '' : 's'} scored`}
            </span>
          }
        />

        {scoredGames === 0 && (
          <EmptyState>
            No points yet. A game pays out when an admin marks it complete.
          </EmptyState>
        )}

        <ol className="flex flex-col gap-2">
          {leaderboard.map((row, index) => (
            <li key={row.teamId}>
              <Link
                href={`/teams/${row.teamId}`}
                className={`block ${index === 0 && scoredGames > 0 ? 'card-hot' : 'card-quiet'}`}
              >
                <span className="flex items-center gap-3">
                  {/* No placings until something is scored — see PlacementBadge. */}
                  <PlacementBadge placement={scoredGames > 0 ? index + 1 : null} />
                  <TeamMark colorHex={row.colorHex} logoUrl={row.logoUrl} size={40} />
                  <span className="min-w-0 flex-1 truncate text-lg font-black underline">
                    {row.teamName}
                  </span>
                  <span className="shrink-0 text-3xl font-black tabular-nums">
                    {row.totalPoints}
                  </span>
                </span>

                <span className="mt-1 flex flex-wrap gap-1.5">
                  {row.firsts > 0 && (
                    <span className="chip" style={{ backgroundColor: 'var(--gold)', color: 'var(--ink)' }}>
                      {row.firsts} &times; 1st
                    </span>
                  )}
                  {row.seconds > 0 && (
                    <span className="chip" style={{ backgroundColor: 'var(--silver)', color: 'var(--ink)' }}>
                      {row.seconds} &times; 2nd
                    </span>
                  )}
                  {row.perGame.map((game) => (
                    <span key={game.gameId} className="chip chip-quiet">
                      {game.gameName} {game.points}
                    </span>
                  ))}
                  {scoredGames > 0 && row.totalPoints < leaderPoints && (
                    <span className="chip">{leaderPoints - row.totalPoints} back</span>
                  )}
                </span>

                {row.overrideReason && (
                  <span className="mt-1 block text-sm font-bold">
                    Tie broken by the admin: {row.overrideReason}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ol>
      </section>

      <p className="text-sm text-muted">
        Tap a team for its roster and player cards.
      </p>

      <Link href="/tv" className="btn w-full">
        Open the big screen
      </Link>

      {remaining.games.length > 0 && (
        <section className="flex flex-col gap-3">
          <SectionHeading
            title="Still to play for"
            aside={
              <span className="text-sm text-muted">
                {remaining.games.length} game{remaining.games.length === 1 ? '' : 's'} to go
              </span>
            }
          />

          <div className="card-quiet flex flex-col gap-2">
            <p className="flex items-baseline gap-2">
              <span className="text-3xl font-black tabular-nums">{remaining.perTeamMax}</span>
              <span className="text-base font-bold">
                point{remaining.perTeamMax === 1 ? '' : 's'} a team can still win
              </span>
            </p>

            <p className="flex flex-wrap gap-1.5">
              {remaining.games.map((game) => (
                <span key={game.gameId} className="chip chip-quiet">
                  {game.gameName} {game.max === null ? '— points not set' : game.max}
                </span>
              ))}
            </p>

            <p className="text-sm text-muted">
              The most one team could add from the games on the board that have not been scored
              {remaining.unpriced > 0 && ', leaving out any with no points set yet'}. More games
              can still be added.
            </p>
          </div>
        </section>
      )}

      {isAdmin(identity) && (
        <OverrideForm
          teams={scoring.teams.map((team) => ({
            id: team.id,
            name: team.name,
            colorHex: team.colorHex,
          }))}
          existing={overrides.map((row) => ({
            teamId: row.teamId,
            priority: row.priority,
            reason: row.reason,
          }))}
          levelGroups={levelGroups}
        />
      )}
    </main>
  );
}
