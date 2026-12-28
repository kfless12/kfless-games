import { eq } from 'drizzle-orm';
import Link from 'next/link';

import { AnnouncementBanner } from '@/app/announcement-banner';
import { Poller } from '@/app/poller';
import { ResultsFeed } from '@/app/results-feed';
import { isAdmin, requireIdentity } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { players, standingsOverrides, teams } from '@/lib/db/schema';
import { loadDraftState, readEventState } from '@/lib/draft-state';
import { loadHeadToHead, loadScoringData } from '@/lib/engine/submit';
import { buildFeed } from '@/lib/feed';
import { matchHref } from '@/lib/game-view';
import { loadMatchFacts } from '@/lib/match-facts-db';
import {
  buildStationQueues,
  describeSides,
  findMyMatches,
  findYoureUp,
  isViewersMatch,
  type QueueViewer,
  type QueueMatch,
  type YoureUp,
} from '@/lib/queue';
import { loadQueueMatches } from '@/lib/queue-db';
import { buildLeaderboard, type ScoringGame } from '@/lib/scoring';
import { EmptyState, EventMark, PlacementBadge, SectionHeading, TeamMark } from '@/app/ui';

export const dynamic = 'force-dynamic';

/** How many results the dashboard's "latest" list shows. */
const FEED_LENGTH = 5;

/**
 * The player dashboard. SPEC.md §7.2 makes this the landing page for anyone with
 * a cookie: the "you're up" banner, their next matches, the live queue, and a
 * standings snapshot.
 *
 * Credential required, like every page but /join — SPEC.md §3.4.
 *
 * This is the page every phone polls every ten seconds, so it does no query it
 * does not show the result of. It used to open with a three-query database
 * health check whose failure branch could not be reached: requireIdentity()
 * has already read the database by then, and a dead database throws there and
 * lands on app/error.tsx.
 */
export default async function Dashboard() {
  const identity = await requireIdentity();

  /*
   * One handle for the whole page, passed to every loader. On Workers a handle
   * is a connection (lib/db/index.ts), and this page is the one seventeen
   * phones ask for every ten seconds: with each loader opening its own it made
   * six, and eight while a draft was live — more than an invocation may hold
   * open at once.
   */
  const db = getDb();

  const [queueMatches, scoring, headToHead, overrides, eventState, recentFacts, meRows] =
    await Promise.all([
      loadQueueMatches(db),
      loadScoringData(db),
      loadHeadToHead(db),
      db.select().from(standingsOverrides),
      readEventState(db),
      // The newest few only. A few more than are shown, because a bye is a
      // finished match too and is not news (lib/feed.ts drops it).
      loadMatchFacts(db, { limit: FEED_LENGTH + 4 }),
      db
        .select({
          fullName: players.fullName,
          photoUrl: players.photoUrl,
          profileComplete: players.profileComplete,
          isCaptain: players.isCaptain,
          teamName: teams.name,
        })
        .from(players)
        .leftJoin(teams, eq(players.teamId, teams.id))
        .where(eq(players.id, identity.personId))
        .limit(1),
    ]);
  const me = meRows[0];

  const feed = buildFeed(recentFacts, FEED_LENGTH);
  // One "now" for the page, so every row's "3 min ago" agrees.
  const now = new Date();

  const queues = buildStationQueues(queueMatches);
  /*
    Targeted at the person, not the team. SPEC.md §7.4: in beer pong a team
    fields two pairs, so pinging the whole team for either pair is wrong three
    times out of four. lib/queue.ts falls back to the whole team when the entry
    has nobody assigned, or when the game is played by the whole team.
  */
  const viewer: QueueViewer = { personId: identity.personId, teamId: identity.teamId };
  const youreUp = findYoureUp(queues, viewer);
  const myMatches = findMyMatches(queueMatches, viewer);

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

  /*
   * The draft, while it is the thing happening. Only a live draft costs the
   * extra read of who is on the clock; for the three days after it the single
   * event_state row above is all this takes.
   */
  const draftStatus = eventState?.draftStatus ?? 'NOT_STARTED';
  const draft = draftStatus === 'LIVE' ? await loadDraftState(db) : null;
  const myPick =
    draft !== null && !draft.paused && draft.onTheClock?.team.captainId === identity.personId;

  return (
    <Shell>
      {/* SPEC.md §7.2: large and unmissable, with the station name. */}
      {youreUp.length > 0 && <YoureUpBanner hits={youreUp} />}

      {/* SPEC.md §17.4. Off the event_state row this page reads anyway. */}
      <AnnouncementBanner
        text={eventState?.announcement}
        postedAt={eventState?.announcementAt}
        now={now}
      />

      {eventState?.awardsRevealedAt && (
        <Link href="/awards" className="card-hot flex items-center justify-between gap-3">
          <span className="min-w-0">
            <span className="eyebrow block">Closing ceremony</span>
            <span className="block text-lg font-black leading-tight">The awards are in</span>
          </span>
          <span className="btn btn-primary shrink-0">See them</span>
        </Link>
      )}

      {draft && myPick && draft.onTheClock && (
        <section role="alert" className="card-shout foam-edge mt-3">
          <p className="display text-[2.4rem] text-amber-bright">Your pick</p>
          <p className="mt-1 text-lg font-bold leading-tight">
            The draft is waiting on you — pick {draft.onTheClock.pickNumber} of {draft.totalPicks}.
          </p>
          <Link href="/draft" className="btn btn-primary mt-4 w-full">
            Go to the draft
          </Link>
        </section>
      )}

      {draft && !myPick && (
        <Link href="/draft" className="card-hot flex items-center justify-between gap-3">
          <span className="min-w-0">
            <span className="eyebrow block">The draft is live</span>
            <span className="block text-lg font-black leading-tight">
              {draft.paused
                ? 'Paused by the admin'
                : draft.onTheClock
                  ? `${draft.onTheClock.team.name} are on the clock`
                  : 'Wrapping up'}
            </span>
            <span className="block text-sm text-muted">
              {draft.picksMade} of {draft.totalPicks} picks in
            </span>
          </span>
          <span className="btn btn-primary shrink-0">Watch</span>
        </Link>
      )}

      {me ? (
        /*
          The whole strip is the way to your own card. It used to end in a Sign
          out button — on the page everyone opens most, an inch from where a
          thumb rests, and signing out means finding your link or code again.
          Sign out now lives at the bottom of /me and asks first.
        */
        <Link href="/me" className="card-quiet flex items-center gap-3">
          {me.photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={me.photoUrl} alt="" className="team-logo size-12 rounded-full" />
          ) : (
            <span
              aria-hidden
              className="size-12 shrink-0 rounded-full border-2 border-dashed border-rule"
            />
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-lg font-black leading-tight">{me.fullName}</span>
            <span className="block truncate text-sm text-muted">
              {me.teamName ?? 'Not drafted yet'}
              {identity.role !== 'PLAYER' && <> &middot; {identity.role.toLowerCase()}</>}
            </span>
          </span>
          <span className="shrink-0 text-sm font-black uppercase tracking-wide underline">
            My card
          </span>
        </Link>
      ) : (
        /*
          identify() already confirmed this player exists, so getting here means
          the row vanished between that check and this query. Offer the way out
          rather than a blank card.
        */
        <section className="card">
          <p className="text-base">We couldn&apos;t load your card. Try signing in again.</p>
          <Link href="/me" className="btn btn-primary mt-3 w-full">
            Try again
          </Link>
        </section>
      )}

      {/*
        SPEC.md §9.1: players fill in their own card "from their dashboard", and
        this is the page a join link lands on. Without a prompt here a new
        arrival saw an empty queue and a table of zeros, and nothing saying the
        one thing they were sent the link to do.
      */}
      {me && !me.profileComplete && (
        <section className="card-hot flex flex-col gap-3">
          <div>
            <p className="eyebrow">One thing to do</p>
            <p className="text-lg font-black leading-tight">Your draft card isn&apos;t finished</p>
            <p className="mt-1 text-base">
              It needs a photo, your eight ratings and a scouting report
              {draftStatus === 'COMPLETE' || me.isCaptain
                ? '.'
                : ' — the captains are picking from these.'}
            </p>
          </div>
          <Link href="/me?edit=1" className="btn btn-primary w-full">
            Finish my card
          </Link>
        </section>
      )}

      {draftStatus === 'NOT_STARTED' && (
        <Link href="/draft" className="card-quiet flex items-center justify-between gap-3">
          <span className="min-w-0">
            <span className="block text-lg font-black leading-tight">
              The draft hasn&apos;t started
            </span>
            <span className="block text-sm text-muted">
              Scout the pool before the captains pick.
            </span>
          </span>
          <span className="shrink-0 text-sm font-black uppercase tracking-wide underline">
            The pool
          </span>
        </Link>
      )}

      <Poller intervalMs={10_000} />

      {myMatches.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionHeading title="Your next matches" />
          <ul className="card flex flex-col">
            {myMatches.slice(0, 6).map((match) => (
              <li key={match.id} className="border-b border-rule last:border-b-0">
                <Link
                  href={
                    match.bracket === 'HEAT'
                      ? `/games/${match.gameId}`
                      : matchHref(match.gameId, match.id)
                  }
                  className="flex min-h-11 items-center justify-between gap-3 py-2"
                >
                  <span className="min-w-0 font-bold leading-tight underline">
                    {describeSides(match)}
                  </span>
                  <span className="shrink-0 text-right text-xs font-bold uppercase leading-snug tracking-wide text-muted">
                    {match.gameName}
                    <br />
                    {match.station ?? 'no station'}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-3">
        <SectionHeading
          title="Live queue"
          aside={
            <Link
              href="/queue"
              className="-my-3 inline-flex min-h-11 items-center text-sm font-black uppercase tracking-wide underline"
            >
              All stations
            </Link>
          }
        />

        {queues.length === 0 ? (
          <EmptyState>
            Nothing is on yet. Matches appear the moment a game is scheduled.
          </EmptyState>
        ) : (
          <ul className="flex flex-col gap-2">
            {queues.map((queue) => (
              <li key={queue.station} className="card-quiet">
                <p className="text-base font-black uppercase tracking-wide">{queue.station}</p>
                <dl className="mt-2 flex flex-col gap-1 text-base">
                  <QueueLine label="Now" match={queue.nowPlaying} viewer={viewer} />
                  <QueueLine label="On deck" match={queue.onDeck} viewer={viewer} />
                  {queue.inTheHole && (
                    <QueueLine label="In the hole" match={queue.inTheHole} viewer={viewer} />
                  )}
                </dl>
              </li>
            ))}
          </ul>
        )}
      </section>

      {feed.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionHeading title="Latest results" />
          <ResultsFeed items={feed} now={now} />
        </section>
      )}

      <section className="flex flex-col gap-2">
        <SectionHeading
          title="Standings"
          aside={
            <Link
              href="/standings"
              className="-my-3 inline-flex min-h-11 items-center text-sm font-black uppercase tracking-wide underline"
            >
              Full table
            </Link>
          }
        />
        <ol className="card flex flex-col">
          {leaderboard.map((row, index) => (
            <li key={row.teamId}>
              <Link href={`/teams/${row.teamId}`} className="flex min-h-11 items-center gap-3 py-1">
                {/* No placings until something has been scored — see PlacementBadge. */}
                <PlacementBadge placement={anythingScored ? index + 1 : null} />
                <TeamMark colorHex={row.colorHex} logoUrl={row.logoUrl} size={32} />
                <span className="min-w-0 flex-1 truncate font-bold underline">{row.teamName}</span>
                <span className="shrink-0 text-2xl font-black tabular-nums">
                  {row.totalPoints}
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </section>

      {/* SPEC.md §17.8. A plain link: counting the photos would be a query on every poll. */}
      <Link href="/album" className="card-quiet flex items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-lg font-black leading-tight">Photo album</span>
          <span className="block text-sm text-muted">Everyone&apos;s photos of the weekend. Add yours.</span>
        </span>
        <span className="shrink-0 text-sm font-black uppercase tracking-wide underline">Open</span>
      </Link>

      {isAdmin(identity) && (
        <Link href="/admin" className="btn w-full">
          Admin console
        </Link>
      )}
    </Shell>
  );
}

/** SPEC.md §7.2: large, unmissable, and names the station. */
function YoureUpBanner({ hits }: { hits: YoureUp[] }) {
  // findYoureUp puts what is on now first, so the headline follows the top line.
  const onNow = hits.some((hit) => hit.slot === 'NOW_PLAYING');

  return (
    <section role="alert" className="card-shout foam-edge mt-3">
      <p className="display text-[2.6rem] text-amber-bright">
        {onNow ? "You're up" : "You're next"}
      </p>

      <ul className="mt-2 flex flex-col gap-3">
        {hits.map((hit) => (
          <li key={`${hit.match.id}-${hit.slot}`}>
            <p className="text-sm font-black uppercase tracking-widest text-amber-bright">
              {hit.slot === 'NOW_PLAYING' ? 'On now' : 'On deck'} &middot; {hit.station}
            </p>
            <p className="text-lg font-bold leading-tight">{describeSides(hit.match)}</p>
            <p className="text-sm opacity-80">{hit.match.gameName}</p>
          </li>
        ))}
      </ul>

      <Link href="/queue" className="btn btn-primary mt-4 w-full">
        Take me there
      </Link>
    </section>
  );
}

function QueueLine({
  label,
  match,
  viewer,
}: {
  label: string;
  match: QueueMatch | null;
  viewer: QueueViewer | null;
}) {
  const isMine = match !== null && isViewersMatch(match, viewer);

  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-sm font-bold uppercase tracking-wide text-muted">{label}</dt>
      <dd className={`text-right ${isMine ? 'font-black' : ''}`}>
        {/* Short form, per SPEC.md §7.4 — the full labels do not fit here. */}
        {match ? describeSides(match) : <span className="text-muted">—</span>}
      </dd>
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-5 px-4 py-6">
      <header className="flex items-center gap-3">
        <EventMark size={52} />
        <div>
          <p className="eyebrow">Three days &middot; four teams &middot; seventeen players</p>
          <h1 className="display mt-0.5 text-[2.1rem]">kfless games</h1>
        </div>
      </header>
      {children}
    </main>
  );
}
