import { asc, eq, inArray } from 'drizzle-orm';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { EmptyState, PageHeader, SectionHeading, TeamMark } from '@/app/ui';
import { canActForTeam, isAdmin, requireIdentity } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { entries, games, players, teams } from '@/lib/db/schema';
import { fullEntryLabel, shortEntryLabel } from '@/lib/entries';
import { isUuid } from '@/lib/uuid';

import { EntryForm, type LineupPlayer } from './entry-form';

export const dynamic = 'force-dynamic';

/**
 * The lineup console. SPEC.md §4.4: captains fill in which of their players
 * take each entry, once the admin has scheduled the game and the entries exist.
 *
 * A captain sees their own team only; the admin sees all four, because at the
 * event the admin will end up doing it for whoever has not.
 */
export default async function LineupPage({ params }: { params: Promise<{ id: string }> }) {
  // Identity first, so an unidentified visitor cannot tell a real id from a
  // made-up one.
  const identity = await requireIdentity();
  const admin = isAdmin(identity);

  const { id } = await params;
  if (!isUuid(id)) notFound();

  const db = getDb();
  const [game] = await db.select().from(games).where(eq(games.id, id)).limit(1);
  if (!game) notFound();

  const [gameEntries, teamRows] = await Promise.all([
    db
      .select({
        id: entries.id,
        label: entries.label,
        playerIds: entries.playerIds,
        teamId: entries.teamId,
      })
      .from(entries)
      .where(eq(entries.gameId, id))
      .orderBy(asc(entries.label)),
    db.select().from(teams).orderBy(asc(teams.draftPosition)),
  ]);

  // Only the teams this person may actually act for — the rest would be a form
  // that always refuses. saveLineup re-checks server-side regardless.
  const editableTeams = teamRows.filter((team) => canActForTeam(identity, team.id));

  const roster = await db
    .select({
      id: players.id,
      fullName: players.fullName,
      nickname: players.nickname,
      teamId: players.teamId,
    })
    .from(players)
    .where(
      editableTeams.length > 0
        ? inArray(
            players.teamId,
            editableTeams.map((team) => team.id),
          )
        : eq(players.id, '00000000-0000-0000-0000-000000000000'),
    )
    .orderBy(asc(players.draftPickNumber), asc(players.fullName));

  const wholeTeamGame = game.entriesPerTeam === 1;

  const nameById = new Map(
    (
      await db
        .select({ id: players.id, fullName: players.fullName })
        .from(players)
    ).map((row) => [row.id, row.fullName]),
  );

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-6 px-4 py-6">
      <PageHeader
        eyebrow="Who is playing"
        title={`${game.name} lineup`}
        action={
          <Link href={`/games/${game.id}`} className="btn btn-quiet">
            Game
          </Link>
        }
      />

      {!identity && (
        <EmptyState>
          Sign in with your link to set a lineup. Anyone can look at the game itself.
        </EmptyState>
      )}

      {identity && editableTeams.length === 0 && (
        <EmptyState>
          Only a team captain or the admin can set a lineup. You can still see who is playing on
          the game page.
        </EmptyState>
      )}

      {identity && editableTeams.length > 0 && gameEntries.length === 0 && (
        <EmptyState>
          This game has no entries yet. The admin schedules the game first, which is what creates
          them.
        </EmptyState>
      )}

      {/*
        A whole-team game has nothing to set. This used to offer the forms anyway
        and say that naming players "only changes who gets the nudge" — but it
        does not even do that: with one entry per team the whole team is nudged
        (§7.4), only captains report (§8), and the label is the team name. The
        form saved a list nothing reads.
      */}
      {wholeTeamGame && editableTeams.length > 0 && gameEntries.length > 0 && (
        <EmptyState>
          {game.name} is played by the whole team, so there is one entry per team and no lineup
          to set. Lineups only matter where a team fields more than one entry, like beer pong.
        </EmptyState>
      )}

      {!wholeTeamGame && editableTeams.map((team) => {
        const teamEntries = gameEntries.filter((entry) => entry.teamId === team.id);
        if (teamEntries.length === 0) return null;

        const teamRoster: LineupPlayer[] = roster
          .filter((player) => player.teamId === team.id)
          .map(({ id: playerId, fullName, nickname }) => ({ id: playerId, fullName, nickname }));

        return (
          <section key={team.id} className="flex flex-col gap-3">
            <SectionHeading
              title={team.name}
              aside={<TeamMark colorHex={team.colorHex} logoUrl={team.logoUrl} size={28} />}
            />

            {teamRoster.length === 0 ? (
              <EmptyState>
                Nobody on this team yet — the draft fills it in before lineups matter.
              </EmptyState>
            ) : (
              <ul className="flex flex-col gap-3">
                {teamEntries.map((entry) => (
                  <EntryForm
                    key={entry.id}
                    entry={{
                      id: entry.id,
                      // The team's current name, not the snapshot (§9.2).
                      label: fullEntryLabel(
                        { label: entry.label, teamName: team.name },
                        wholeTeamGame,
                      ),
                      shortLabel:
                        shortEntryLabel(
                          {
                            label: entry.label,
                            teamName: team.name,
                            teamDraftPosition: team.draftPosition,
                            playerNames: (entry.playerIds ?? [])
                              .map((playerId) => nameById.get(playerId))
                              .filter((name): name is string => name !== undefined),
                          },
                          wholeTeamGame,
                        ) ?? entry.label,
                      playerIds: entry.playerIds ?? [],
                    }}
                    roster={teamRoster}
                    entrySize={game.entrySize}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}

      {!wholeTeamGame && (
        <p className="text-sm text-muted">
          Optional. Leave an entry blank and the whole team gets the nudge, and the captain can
          still report the score either way.
          {admin && ' As admin you can set any team’s lineup.'}
        </p>
      )}
    </main>
  );
}
