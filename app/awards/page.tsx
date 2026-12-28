import Link from 'next/link';

import { Poller } from '@/app/poller';
import { EmptyState, PageHeader, PlacementBadge, SectionHeading, TeamMark } from '@/app/ui';
import { computeAwards, type Award } from '@/lib/awards';
import { isAdmin, requireIdentity } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { players, standingsOverrides } from '@/lib/db/schema';
import { readEventState } from '@/lib/draft-state';
import { displayNames } from '@/lib/entries';
import { loadHeadToHead, loadScoringData } from '@/lib/engine/submit';
import { matchHref } from '@/lib/game-view';
import { loadMatchFacts } from '@/lib/match-facts-db';
import { overallRating } from '@/lib/profile';
import { playerRecords } from '@/lib/records';
import { buildLeaderboard, type ScoringGame } from '@/lib/scoring';

import { RevealForm } from './reveal-form';

export const dynamic = 'force-dynamic';

/**
 * Awards night — SPEC.md §17.6. The podium, and the superlatives the weekend
 * earned, on one page built to be screenshotted into the group chat.
 *
 * Kept from everyone but the admin until the admin reveals it, so the
 * ceremony is not spoiled by somebody opening the page on Saturday afternoon.
 * That is enforced here, before anything is read: an unrevealed page loads no
 * results for a non-admin, so there is nothing in it to find.
 */
export default async function AwardsPage() {
  const identity = await requireIdentity();
  const admin = isAdmin(identity);

  // One handle for every read — lib/db/index.ts.
  const db = getDb();
  const eventState = await readEventState(db);
  const revealed = eventState?.awardsRevealedAt != null;

  if (!revealed && !admin) {
    return (
      <Frame>
        {/* So the page changes by itself the moment they are revealed. */}
        <Poller intervalMs={15_000} />
        <section className="card-hot text-center">
          <p className="display text-[2rem]">Not yet</p>
          <p className="mt-2 text-lg font-bold">
            The awards are announced at the closing ceremony.
          </p>
          <p className="mt-1 text-base text-muted">This page will change when they are.</p>
        </section>
        <Link href="/standings" className="btn w-full">
          See the standings
        </Link>
      </Frame>
    );
  }

  const [scoring, headToHead, overrides, facts, playerRows] = await Promise.all([
    loadScoringData(db),
    loadHeadToHead(db),
    db.select().from(standingsOverrides),
    loadMatchFacts(db),
    // Named columns: this page is seen by everyone, and email is not for it.
    db
      .select({
        id: players.id,
        fullName: players.fullName,
        nickname: players.nickname,
        photoUrl: players.photoUrl,
        teamId: players.teamId,
        isCaptain: players.isCaptain,
        draftPickNumber: players.draftPickNumber,
        isMisterIrrelevant: players.isMisterIrrelevant,
        beerPong: players.beerPong,
        chugging: players.chugging,
        flipCup: players.flipCup,
        endurance: players.endurance,
        clutch: players.clutch,
        trashTalk: players.trashTalk,
        handEye: players.handEye,
        recovery: players.recovery,
      })
      .from(players),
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
  const anythingScored = scoring.games.some((game) => game.status === 'COMPLETE');
  const unfinished = scoring.games.filter((game) => game.status !== 'COMPLETE').length;

  const awards = computeAwards({
    players: playerRows.map((player) => ({
      id: player.id,
      fullName: player.fullName,
      isCaptain: player.isCaptain,
      draftPickNumber: player.draftPickNumber,
      isMisterIrrelevant: player.isMisterIrrelevant,
      overall: overallRating(player),
    })),
    records: playerRecords(facts, playerRows),
    facts,
  });

  const playerById = new Map(playerRows.map((player) => [player.id, player]));
  const teamById = new Map(scoring.teams.map((team) => [team.id, team]));
  const champion = anythingScored ? leaderboard[0] : undefined;
  const championRoster = champion
    ? displayNames(
        playerRows
          .filter((player) => player.teamId === champion.teamId)
          .sort((a, b) => Number(b.isCaptain) - Number(a.isCaptain) || a.fullName.localeCompare(b.fullName))
          .map((player) => player.fullName),
      )
    : [];

  return (
    <Frame>
      {admin && !revealed && (
        <section className="card-shout flex flex-col gap-3">
          <div>
            <p className="display text-[1.6rem] text-amber-bright">Only you can see this</p>
            <p className="mt-1 text-base">
              Everyone else gets a &ldquo;not yet&rdquo; page until you reveal it. Read them out
              first, then tap.
            </p>
          </div>
          <RevealForm revealed={false} />
        </section>
      )}

      {unfinished > 0 && (
        <p className="card-quiet text-base">
          <span className="font-black">Not final.</span> {unfinished} game
          {unfinished === 1 ? ' has' : 's have'} not been scored yet, so the podium and the awards
          can still change.
        </p>
      )}

      {champion ? (
        <>
          <section className="card-hot relative overflow-hidden text-center">
            <Confetti />
            <p className="eyebrow">Champions</p>
            <div className="mt-2 flex justify-center">
              <TeamMark colorHex={champion.colorHex} logoUrl={champion.logoUrl} size={96} />
            </div>
            <h2 className="display mt-3 break-words text-[2.4rem]">{champion.teamName}</h2>
            <p className="mt-2 text-6xl font-black tabular-nums leading-none">
              {champion.totalPoints}
            </p>
            <p className="text-sm font-bold uppercase tracking-widest text-muted">points</p>
            {championRoster.length > 0 && (
              <p className="mt-3 text-lg font-bold leading-snug">{championRoster.join(' · ')}</p>
            )}
          </section>

          <ol className="card flex flex-col">
            {leaderboard.slice(1).map((row, index) => (
              <li key={row.teamId} className="border-b border-rule last:border-b-0">
                <Link href={`/teams/${row.teamId}`} className="flex min-h-11 items-center gap-3 py-2">
                  <PlacementBadge placement={index + 2} />
                  <TeamMark colorHex={row.colorHex} logoUrl={row.logoUrl} size={36} />
                  <span className="min-w-0 flex-1 truncate text-lg font-black underline">
                    {row.teamName}
                  </span>
                  <span className="shrink-0 text-2xl font-black tabular-nums">
                    {row.totalPoints}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <EmptyState>Nothing has been scored yet, so there is no podium.</EmptyState>
      )}

      <section className="flex flex-col gap-3">
        <SectionHeading title="Awards" />

        {awards.length === 0 ? (
          <EmptyState>No awards yet. They come from results, and there are none.</EmptyState>
        ) : (
          <ul className="flex flex-col gap-3">
            {awards.map((award) => (
              <li key={award.key}>
                <AwardCard
                  award={award}
                  people={
                    award.kind === 'PLAYER'
                      ? award.playerIds.flatMap((id) => {
                          const player = playerById.get(id);
                          if (!player) return [];
                          const team = player.teamId ? teamById.get(player.teamId) : undefined;
                          return [
                            {
                              id: player.id,
                              fullName: player.fullName,
                              nickname: player.nickname,
                              photoUrl: player.photoUrl,
                              teamName: team?.name ?? null,
                              teamColor: team?.colorHex ?? null,
                            },
                          ];
                        })
                      : []
                  }
                />
              </li>
            ))}
          </ul>
        )}

        <p className="text-sm text-muted">
          Worked out from the results as they stand, the draft order, and what people wrote on
          their own cards. Correct a result and these follow. None of it affects the scoring.
        </p>
      </section>

      {admin && revealed && (
        <section className="flex flex-col gap-2 border-t-[3px] border-ink pt-5">
          <p className="text-base text-muted">
            Everyone can see this page. Hiding it puts the &ldquo;not yet&rdquo; page back.
          </p>
          <RevealForm revealed />
        </section>
      )}
    </Frame>
  );
}

type AwardPerson = {
  id: string;
  fullName: string;
  nickname: string | null;
  photoUrl: string | null;
  teamName: string | null;
  teamColor: string | null;
};

function AwardCard({ award, people }: { award: Award; people: AwardPerson[] }) {
  if (award.kind === 'MATCH') {
    return (
      <Link href={matchHref(award.gameId, award.matchId)} className="card block">
        <p className="eyebrow">{award.title}</p>
        <p className="mt-1 text-lg font-black leading-tight underline">{award.citation}</p>
      </Link>
    );
  }

  return (
    <div className="card flex flex-col gap-2">
      <p className="eyebrow">{award.title}</p>

      <ul className="flex flex-col gap-2">
        {people.map((person) => (
          <li key={person.id}>
            <Link href={`/players/${person.id}`} className="flex min-h-11 items-center gap-3">
              {person.photoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={person.photoUrl} alt="" className="team-logo size-14 rounded-full" />
              ) : (
                <span
                  aria-hidden
                  className="size-14 shrink-0 rounded-full border-2 border-dashed border-rule"
                />
              )}
              <span className="min-w-0 flex-1">
                <span className="block text-xl font-black leading-tight underline">
                  {person.fullName}
                </span>
                <span className="flex items-center gap-1.5 text-sm text-muted">
                  {person.teamColor && (
                    <span
                      aria-hidden
                      className="swatch"
                      style={{ backgroundColor: person.teamColor }}
                    />
                  )}
                  {person.nickname ? <>&ldquo;{person.nickname}&rdquo;</> : person.teamName}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>

      <p className="text-base">{award.citation}</p>
    </div>
  );
}

/*
 * A dozen scraps of paper, once, behind the champions. Positions are fixed
 * rather than random so the server and the browser draw the same thing; the
 * stylesheet hides it for anyone who has asked for less motion.
 */
const SCRAPS = [4, 12, 21, 29, 37, 46, 54, 63, 71, 80, 88, 95];

function Confetti() {
  return (
    <span aria-hidden className="confetti">
      {SCRAPS.map((left, index) => (
        <i key={left} style={{ left: `${left}%`, animationDelay: `${(index % 5) * 0.18}s` }} />
      ))}
    </span>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-5 px-4 py-6">
      <PageHeader
        eyebrow="Closing ceremony"
        title="Awards"
        action={
          <Link href="/" className="btn btn-quiet">
            Home
          </Link>
        }
      />
      {children}
    </main>
  );
}
