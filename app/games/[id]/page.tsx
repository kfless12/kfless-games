import { asc, eq, inArray } from 'drizzle-orm';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { Markdown } from '@/app/markdown';
import { BracketView } from '@/app/games/bracket-view';
import { CompleteControls, type TiedEntry } from '@/app/games/complete-controls';
import { FfaForm, type FfaEntry } from '@/app/games/ffa-form';
import { MatchCard, type MatchCardData } from '@/app/games/match-card';
import { Poller } from '@/app/poller';
import { isAdmin, requireIdentity } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { entries, gameResults, games, matchParticipants, matches, players, teams } from '@/lib/db/schema';
import { displayNames, fullEntryLabel, shortEntryLabel } from '@/lib/entries';
import { authorizeSubmission, roundRobinStandings } from '@/lib/engine/submit';
import {
  groupMatches,
  isDormantReset,
  matchAnchorId,
  matchTitle,
  type ViewMatch,
} from '@/lib/game-view';
import {
  FORMAT_LABELS,
  formatPointsMatrix,
  type GameFormat,
  type GameStatus,
  STATUS_LABELS,
} from '@/lib/games';
import { isUuid } from '@/lib/uuid';
import { EmptyState, PageHeader, PlacementBadge, SectionHeading } from '@/app/ui';

export const dynamic = 'force-dynamic';

/**
 * One game: what can be played right now, the bracket or table, what has been
 * decided, and what is still waiting. Credential required (SPEC.md §3.4).
 *
 * The order is the point. Reporting a result is the thing people come here to
 * do, so the matches that can be reported lead; see lib/game-view.ts.
 */
export default async function GamePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ match?: string }>;
}) {
  // Identity first: a visitor with no credential gets the join screen whether
  // or not the id exists, rather than a 404 that says which ids are real.
  const identity = await requireIdentity();
  const admin = isAdmin(identity);

  const { id } = await params;
  if (!isUuid(id)) notFound();

  const db = getDb();
  const [game] = await db.select().from(games).where(eq(games.id, id)).limit(1);
  if (!game) notFound();

  // The match a link from the queue pointed at, if any (lib/game-view.ts).
  const { match: focusRaw } = await searchParams;
  const focusId = isUuid(focusRaw) ? focusRaw : null;

  const [allMatches, gameEntries, results] = await Promise.all([
    db
      .select()
      .from(matches)
      .where(eq(matches.gameId, id))
      .orderBy(asc(matches.bracket), asc(matches.round), asc(matches.slot)),
    db
      .select({
        id: entries.id,
        label: entries.label,
        seed: entries.seed,
        playerIds: entries.playerIds,
        teamId: entries.teamId,
        teamName: teams.name,
        teamColor: teams.colorHex,
        teamDraftPosition: teams.draftPosition,
      })
      .from(entries)
      .innerJoin(teams, eq(teams.id, entries.teamId))
      .where(eq(entries.gameId, id)),
    db
      .select({
        entryId: gameResults.entryId,
        placement: gameResults.placement,
        pointsAwarded: gameResults.pointsAwarded,
      })
      .from(gameResults)
      .where(eq(gameResults.gameId, id))
      .orderBy(asc(gameResults.placement)),
  ]);

  const entryById = new Map(gameEntries.map((entry) => [entry.id, entry]));

  const wholeTeamGame = game.entriesPerTeam === 1;

  /*
   * Names for assigned players, for the short labels on the bracket (§7.4) and
   * the "who is in this entry" line on the match cards. One query for the whole
   * game rather than one per entry.
   */
  const assignedIds = [...new Set(gameEntries.flatMap((entry) => entry.playerIds ?? []))];
  const nameById = new Map<string, string>();
  if (assignedIds.length > 0) {
    const named = await db
      .select({ id: players.id, fullName: players.fullName })
      .from(players)
      .where(inArray(players.id, assignedIds));
    for (const row of named) nameById.set(row.id, row.fullName);
  }

  /** Full names of the players assigned to an entry, in entry order. */
  const assignedNamesFor = (entryId: string | null): string[] => {
    const entry = entryId ? entryById.get(entryId) : undefined;
    // Drop ids with no name rather than rendering "?" for them.
    return (entry?.playerIds ?? [])
      .map((playerId) => nameById.get(playerId))
      .filter((name): name is string => name !== undefined);
  };

  const shortLabelFor = (entryId: string | null): string | null => {
    if (!entryId) return null;
    const entry = entryById.get(entryId);
    if (!entry) return null;
    return shortEntryLabel(
      {
        label: entry.label,
        teamName: entry.teamName,
        teamDraftPosition: entry.teamDraftPosition,
        playerNames: assignedNamesFor(entryId),
      },
      wholeTeamGame,
    );
  };

  /*
   * The full label, from the team's current name. entries.label is a snapshot
   * from when the bracket was built; SPEC.md §9.2 lets a captain rename the
   * team afterwards, and the old name must not linger on the cards.
   */
  const labelFor = (entryId: string | null): string | null => {
    if (!entryId) return null;
    const entry = entryById.get(entryId);
    if (!entry) return null;
    return fullEntryLabel({ label: entry.label, teamName: entry.teamName }, wholeTeamGame);
  };

  const participants =
    allMatches.length > 0
      ? await db
          .select()
          .from(matchParticipants)
          .where(inArray(matchParticipants.matchId, allMatches.map((match) => match.id)))
          .orderBy(asc(matchParticipants.slot))
      : [];

  const participantsByMatch = new Map<string, typeof participants>();
  for (const row of participants) {
    participantsByMatch.set(row.matchId, [...(participantsByMatch.get(row.matchId) ?? []), row]);
  }

  const singleElimination = game.format === 'SINGLE_ELIM';
  const lastRoundOf = new Map<string, number>();
  for (const match of allMatches) {
    lastRoundOf.set(match.bracket, Math.max(lastRoundOf.get(match.bracket) ?? 0, match.round));
  }

  /** Each match as its card, plus the facts the page orders and groups it by. */
  type Row = ViewMatch & { card: MatchCardData; title: string };

  const rows: Row[] = allMatches.map((match) => {
    const sides = participantsByMatch.get(match.id) ?? [];
    return {
      id: match.id,
      bracket: match.bracket,
      round: match.round,
      slot: match.slot,
      status: match.status,
      queuePosition: match.queuePosition,
      completedAt: match.completedAt,
      filledSides: sides.filter((side) => side.entryId !== null).length,
      totalSides: sides.length,
      title: matchTitle({
        bracket: match.bracket,
        round: match.round,
        lastRound: lastRoundOf.get(match.bracket) ?? match.round,
        singleElimination,
      }),
      card: {
        id: match.id,
        bracket: match.bracket,
        round: match.round,
        slot: match.slot,
        status: match.status,
        station: match.station,
        sides: sides.map((participant) => {
          const entry = participant.entryId ? entryById.get(participant.entryId) : undefined;
          return {
            entryId: participant.entryId,
            label: labelFor(participant.entryId),
            shortLabel: shortLabelFor(participant.entryId),
            // In a whole-team game the entry is the team, so there is nobody
            // to single out.
            players: wholeTeamGame ? [] : displayNames(assignedNamesFor(participant.entryId)),
            teamName: entry?.teamName ?? null,
            teamColor: entry?.teamColor ?? null,
            score: participant.score,
            isWinner: participant.isWinner,
          };
        }),
      },
    };
  });

  const cards = rows.map((row) => row.card);

  /*
   * SPEC.md §8, decided by the same function the server uses rather than a
   * second copy of the rule. When this drifted from the server the button and
   * the action disagreed, which reads as the app being broken; and it now has
   * an extra clause (assigned players) that would be easy to miss here.
   * lib/engine/submit.ts re-checks it server-side regardless — invariant 6.
   */
  const canReport = (match: MatchCardData) =>
    authorizeSubmission({
      identity,
      entriesInMatch: match.sides
        .map((side) => (side.entryId ? entryById.get(side.entryId) : undefined))
        .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined)
        .map((entry) => ({ teamId: entry.teamId, playerIds: entry.playerIds ?? [] })),
      captainTeamId: identity?.teamId ?? null,
      wholeTeamGame,
    }).allowed;

  const outstanding = allMatches.filter((match) => {
    if (match.status === 'COMPLETE') return false;
    const filled = (participantsByMatch.get(match.id) ?? []).filter((p) => p.entryId !== null);
    // A reset that never activated is not outstanding.
    if (match.bracket === 'GRAND_FINAL' && match.round === 2 && filled.length < 2) return false;
    return true;
  }).length;

  const heat = game.format === 'RANKED_FFA' ? allMatches[0] : null;
  const heatDecided = heat?.status === 'COMPLETE';
  const ffaEntries: FfaEntry[] = heat
    ? (participantsByMatch.get(heat.id) ?? []).map((participant) => {
        const entry = participant.entryId ? entryById.get(participant.entryId) : undefined;
        return {
          entryId: participant.entryId ?? '',
          label: labelFor(participant.entryId) ?? 'Unknown',
          teamColor: entry?.teamColor ?? null,
          placement: participant.rank,
          rawScore: participant.score,
        };
      })
    : [];
  const heatOrder = [...ffaEntries].sort(
    (a, b) => (a.placement ?? Number.MAX_SAFE_INTEGER) - (b.placement ?? Number.MAX_SAFE_INTEGER),
  );
  // The optional time or count from the heat (§6.4), to show beside a placing.
  const rawScoreByEntry = new Map(ffaEntries.map((entry) => [entry.entryId, entry.rawScore]));

  const rr = game.format === 'ROUND_ROBIN' ? await roundRobinStandings(id, db) : null;

  /*
   * SPEC.md §6.3 tie-breaker 3. The engine reports the groups it could not
   * separate; the admin's coin flip settles them through CompleteControls,
   * which posts the order back to markGameComplete. Labels and colours go with
   * the ids so the admin is ordering names, not uuids.
   */
  /*
   * Once scored, the table follows game_results rather than the live
   * tie-breaker pass: a coin flip lives only in the recorded placements (and
   * the audit log), so re-deriving the order here would show the pre-flip
   * table under a "Final placings" list that disagrees with it.
   */
  const placementByEntry = new Map(results.map((result) => [result.entryId, result.placement]));
  const tableRows =
    rr && game.status === 'COMPLETE' && results.length > 0
      ? [...rr.outcome.standings].sort(
          (a, b) =>
            (placementByEntry.get(a.entryId) ?? Number.MAX_SAFE_INTEGER) -
            (placementByEntry.get(b.entryId) ?? Number.MAX_SAFE_INTEGER),
        )
      : (rr?.outcome.standings ?? []);

  const ties: TiedEntry[][] = (rr?.outcome.unresolvedTies ?? []).map((group) =>
    group.map((entryId) => ({
      entryId,
      label: labelFor(entryId) ?? 'Unknown',
      teamColor: entryById.get(entryId)?.teamColor ?? null,
    })),
  );

  const isBracket = game.format === 'DOUBLE_ELIM' || game.format === 'SINGLE_ELIM';

  // A heat is reported through its own form, not as a list of match cards.
  const groups = heat ? { playNow: [], results: [], waiting: [] } : groupMatches(rows);
  const stillWaiting = groups.waiting.filter((row) => !isDormantReset(row));

  const scoreHint =
    game.format === 'ROUND_ROBIN'
      ? 'Scores are optional, but they break ties in the table — enter both or neither.'
      : undefined;

  const renderCard = (row: Row) => (
    <MatchCard
      key={row.id}
      match={row.card}
      canReport={canReport(row.card)}
      label={row.title}
      anchor={matchAnchorId(row.id)}
      focused={row.id === focusId}
      scoreHint={scoreHint}
    />
  );

  const live = game.status === 'SCHEDULED' || game.status === 'ACTIVE';

  /*
   * Lineups only mean anything where a team fields more than one entry: they
   * decide the short labels, who gets the "you're up" nudge, and which players
   * may report (§4.4, §7.4, §8). In a whole-team game all three ignore them, so
   * the link was a prominent button to a form that changes nothing.
   */
  const canSetLineups =
    (admin || identity.role === 'CAPTAIN') &&
    gameEntries.length > 0 &&
    !wholeTeamGame &&
    game.status !== 'COMPLETE';

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-6 px-4 py-6">
      <PageHeader
        eyebrow={FORMAT_LABELS[game.format as GameFormat]}
        title={game.name}
        action={
          <Link href="/games" className="btn btn-quiet">
            Games
          </Link>
        }
      />

      {/*
        A bracket left open on a phone goes stale the moment anyone else reports
        a result, and SPEC.md §7.3 is blunt about stale data shown as current.
        Slower than the queue's 10s: this is the heaviest page to render and it
        only matters while the game is being played. Typing in a result form
        survives a refresh — the inputs are uncontrolled.
      */}
      {live && allMatches.length > 0 && <Poller intervalMs={15_000} />}

      <div className="flex flex-wrap gap-2">
        <span className={`chip ${game.status === 'ACTIVE' ? 'chip-amber' : 'chip-quiet'}`}>
          {STATUS_LABELS[game.status as GameStatus]}
        </span>
        {game.station && <span className="chip chip-quiet">{game.station}</span>}
        {game.scheduledDay !== null && (
          <span className="chip chip-quiet">Day {game.scheduledDay}</span>
        )}
        <span className="chip chip-quiet whitespace-normal">
          {game.format === 'ROUND_ROBIN'
            ? game.pointsPerWin === null
              ? 'points per win not set'
              : `${game.pointsPerWin} points a win`
            : `Pays ${formatPointsMatrix(game.pointsMatrix)}`}
        </span>
      </div>

      {/*
        SPEC.md §4.3: rules are markdown the admin typed into the game form.
        Behind a disclosure so a long rule sheet does not push the bracket off
        the first screen — but one tap away, because "how do we play this
        again" is the question people have standing at the table.
      */}
      {game.rules && game.rules.trim() !== '' && (
        <details className="card-quiet disclosure">
          <summary>How to play</summary>
          <div className="mt-3 border-t-2 border-rule pt-3">
            <Markdown source={game.rules} />
          </div>
        </details>
      )}

      {allMatches.length === 0 && (
        <EmptyState>
          Not scheduled yet.{' '}
          {admin ? (
            <>
              Build it from{' '}
              <Link href="/admin/games" className="font-bold underline">
                manage games
              </Link>{' '}
              when it is time.
            </>
          ) : (
            'The admin sets it up when it is time, and its matches appear here and in the queue.'
          )}
        </EmptyState>
      )}

      {results.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionHeading
            title="Final placings"
            aside={<span className="text-sm text-muted">points</span>}
          />
          <ol className="card flex flex-col gap-2">
            {results.map((result) => {
              const entry = entryById.get(result.entryId);
              const rawScore = rawScoreByEntry.get(result.entryId) ?? null;
              return (
                <li key={result.entryId} className="flex items-center gap-3">
                  <PlacementBadge placement={result.placement} />
                  <span
                    aria-hidden
                    className="swatch"
                    style={{ backgroundColor: entry?.teamColor ?? 'transparent' }}
                  />
                  <span className="min-w-0 flex-1 truncate font-bold">
                    {labelFor(result.entryId) ?? 'Unknown'}
                  </span>
                  {rawScore !== null && (
                    <span className="shrink-0 text-sm tabular-nums text-muted">{rawScore}</span>
                  )}
                  <span className="shrink-0 text-lg font-black tabular-nums">
                    {result.pointsAwarded}
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {/*
        Only when there is something for the admin to do: score it, rescore it,
        reopen it. While matches are still being played the panel was a box
        holding one sentence — "4 matches still to play" — above the matches
        themselves.
      */}
      {admin && allMatches.length > 0 && (game.status === 'COMPLETE' || outstanding === 0) && (
        <CompleteControls
          /*
            Keyed on who is tied. The panel keeps the admin's coin-flip order in
            state, taken from `ties` when it mounts — and this page refreshes
            under it. A result corrected afterwards can create a tie that was
            not there, or change who is in one; without a remount the panel
            went on holding the old order, offered a live button with nothing
            to confirm, and the server refused it until the admin left the
            page and came back.
          */
          key={ties.map((group) => group.map((entry) => entry.entryId).join(',')).join('|')}
          gameId={game.id}
          status={game.status}
          outstanding={outstanding}
          ties={ties}
        />
      )}

      {/*
        What can be played right now, first. This was the bottom of the page:
        under the placings, the admin panel and the whole bracket, in bracket
        order with finished and unplayable matches around it.
      */}
      {groups.playNow.length > 0 && (
        <section className="flex flex-col gap-3">
          <SectionHeading
            title="Play now"
            aside={
              <span className="text-sm text-muted">
                {groups.playNow.length} ready
              </span>
            }
          />
          <ul className="flex flex-col gap-3">{groups.playNow.map(renderCard)}</ul>
        </section>
      )}

      {canSetLineups && (
        <Link href={`/games/${game.id}/lineup`} className="btn w-full">
          Set lineups
        </Link>
      )}

      {rr && tableRows.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionHeading
            title="Table"
            aside={<span className="text-sm text-muted">wins decide the points</span>}
          />
          <ul className="card flex flex-col gap-2">
            {tableRows.map((row, index) => {
              const entry = entryById.get(row.entryId);
              return (
                <li key={row.entryId} className="flex items-center gap-3">
                  <PlacementBadge placement={index + 1} />
                  <span
                    aria-hidden
                    className="swatch"
                    style={{ backgroundColor: entry?.teamColor ?? 'transparent' }}
                  />
                  <span className="min-w-0 flex-1 truncate font-bold">
                    {labelFor(row.entryId) ?? 'Unknown'}
                  </span>
                  <span className="shrink-0 text-sm tabular-nums text-muted">
                    {row.wins}W {row.losses}L &middot; {row.differential > 0 ? '+' : ''}
                    {row.differential}
                  </span>
                </li>
              );
            })}
          </ul>
          {rr.outcome.unresolvedTies.length > 0 && game.status !== 'COMPLETE' && outstanding === 0 && (
            <p className="card-hot text-base font-bold">
              {rr.outcome.unresolvedTies[0].length} entries are level on wins, head-to-head and
              differential. That needs a coin flip &mdash; the admin records it{' '}
              {admin ? 'in the admin panel above' : 'before the game can be scored'}.
            </p>
          )}
        </section>
      )}

      {/*
        The heat, for everyone who is not the admin. Only the admin got anything
        here before — the form below — so for a guest a free-for-all was a page
        of four chips and nothing else until it was scored. The admin's form
        already lists the same teams, so they do not get it twice.
      */}
      {heat && ffaEntries.length > 0 && results.length === 0 && !admin && (
        <section className="flex flex-col gap-2">
          <SectionHeading
            title={heatDecided ? 'Finishing order' : 'The heat'}
            aside={
              <span className="text-sm text-muted">
                {heatDecided ? 'not scored yet' : 'everyone at once'}
              </span>
            }
          />
          <ol className="card flex flex-col gap-2">
            {(heatDecided ? heatOrder : ffaEntries).map((entry) => (
              <li key={entry.entryId} className="flex items-center gap-3">
                {heatDecided && entry.placement !== null ? (
                  <PlacementBadge placement={entry.placement} />
                ) : null}
                <span
                  aria-hidden
                  className="swatch"
                  style={{ backgroundColor: entry.teamColor ?? 'transparent' }}
                />
                <span className="min-w-0 flex-1 truncate font-bold">{entry.label}</span>
                {heatDecided && entry.rawScore !== null && (
                  <span className="shrink-0 text-sm tabular-nums text-muted">{entry.rawScore}</span>
                )}
              </li>
            ))}
          </ol>
          <p className="text-base text-muted">
            {heatDecided
              ? 'The admin has the finishing order. Points land when the game is marked complete.'
              : 'Every team goes at once. The admin records the finishing order when it is over.'}
          </p>
        </section>
      )}

      {heat && ffaEntries.length > 0 && admin && (
        <section className="flex flex-col gap-3">
          <SectionHeading title={heatDecided ? 'Change the order' : 'Record the order'} />
          <FfaForm matchId={heat.id} entries={ffaEntries} />
        </section>
      )}

      {isBracket && cards.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionHeading
            title="Bracket"
            aside={<span className="text-sm text-muted">swipe sideways</span>}
          />
          <BracketView matches={cards} />
        </section>
      )}

      {groups.results.length > 0 && (
        <section className="flex flex-col gap-3">
          <SectionHeading
            title="Results"
            aside={<span className="text-sm text-muted">newest first</span>}
          />
          <ul className="flex flex-col gap-3">{groups.results.map(renderCard)}</ul>
        </section>
      )}

      {/*
        Matches waiting on an earlier result carry no information the bracket
        above does not — two empty slots each — so they fold away.
      */}
      {stillWaiting.length > 0 && (
        <details className="card-quiet disclosure">
          <summary>{stillWaiting.length} still to come</summary>
          <ul className="mt-3 flex flex-col gap-3">{groups.waiting.map(renderCard)}</ul>
        </details>
      )}
    </main>
  );
}
