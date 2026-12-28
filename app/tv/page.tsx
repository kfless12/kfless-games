import Link from 'next/link';

import { AnnouncementBanner } from '@/app/announcement-banner';
import { Poller } from '@/app/poller';
import { EventMark, TeamMark } from '@/app/ui';
import { requireIdentity } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { standingsOverrides } from '@/lib/db/schema';
import { readEventState } from '@/lib/draft-state';
import { loadHeadToHead, loadScoringData } from '@/lib/engine/submit';
import { buildFeed, feedHeadline, timeAgo } from '@/lib/feed';
import { loadMatchFacts } from '@/lib/match-facts-db';
import { pointsStillAvailable, type RemainingGame } from '@/lib/points-remaining';
import { buildStationQueues, describeSides, type QueueMatch } from '@/lib/queue';
import { loadQueueMatches } from '@/lib/queue-db';
import { buildLeaderboard, type ScoringGame } from '@/lib/scoring';

import { KeepAwake } from './keep-awake';

export const dynamic = 'force-dynamic';

const FEED_LENGTH = 4;

/*
 * Sizes that follow the screen. This page is read from across a yard on
 * whatever it is put on — a television, a laptop, a tablet against a cooler —
 * so type is set in viewport widths with a floor and a ceiling rather than in
 * the fixed sizes the phone pages use.
 */
const TEAM_NAME = 'text-[clamp(1.5rem,3.3vw,4.25rem)]';
const TEAM_POINTS = 'text-[clamp(2.25rem,5.2vw,6.5rem)]';
const PANEL_TITLE = 'text-[clamp(0.875rem,1.25vw,1.5rem)]';
const LINE_BIG = 'text-[clamp(1.125rem,2vw,2.5rem)]';
const LINE_SMALL = 'text-[clamp(0.875rem,1.3vw,1.5rem)]';

/**
 * The big screen — SPEC.md §17.5. The standings, what is on at each station
 * and the latest results, on one page meant to be left up where everyone can
 * see it.
 *
 * Read-only, and credential required like every other page (§3.4): it carries
 * team and player names, so the device showing it signs in with somebody's
 * link or code first.
 */
export default async function BigScreen() {
  await requireIdentity();

  // One handle for every read — lib/db/index.ts.
  const db = getDb();

  const [queueMatches, scoring, headToHead, overrides, eventState, recentFacts] =
    await Promise.all([
      loadQueueMatches(db),
      loadScoringData(db),
      loadHeadToHead(db),
      db.select().from(standingsOverrides),
      readEventState(db),
      loadMatchFacts(db, { limit: FEED_LENGTH + 4 }),
    ]);

  const now = new Date();
  const queues = buildStationQueues(queueMatches);
  const feed = buildFeed(recentFacts, FEED_LENGTH);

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
  const remaining = pointsStillAvailable(
    scoring.games as unknown as RemainingGame[],
    scoring.teams.length,
  );

  return (
    <main className="mx-auto flex w-full max-w-[120rem] flex-1 flex-col gap-[1.5vw] px-[2vw] py-[1.5vw]">
      <KeepAwake />

      <header className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-[1vw]">
          <EventMark size={56} />
          <h1 className="display text-[clamp(1.75rem,3.2vw,4rem)]">kfless games</h1>
        </div>
        <div className="flex items-center gap-4">
          {/* Fifteen seconds: one screen, and it only has to keep up with a yard. */}
          <Poller intervalMs={15_000} />
          <Link href="/" className="btn btn-quiet">
            Exit
          </Link>
        </div>
      </header>

      <AnnouncementBanner
        text={eventState?.announcement}
        postedAt={eventState?.announcementAt}
        now={now}
        size="screen"
      />

      <div className="grid flex-1 gap-[1.5vw] lg:grid-cols-[1.15fr_1fr]">
        <section className="flex flex-col gap-[0.8vw]">
          <h2 className={`eyebrow ${PANEL_TITLE}`}>Standings</h2>

          <ol className="flex flex-col gap-[0.8vw]">
            {leaderboard.map((row, index) => {
              const placement = anythingScored ? index + 1 : null;
              const medal =
                placement === 1
                  ? 'var(--gold)'
                  : placement === 2
                    ? 'var(--silver)'
                    : placement === 3
                      ? 'var(--bronze)'
                      : null;

              return (
                <li
                  key={row.teamId}
                  className={`flex items-center gap-[1.2vw] rounded-xl border-[3px] border-ink px-[1.4vw] py-[0.9vw] ${
                    placement === 1 ? 'bg-foam shadow-[var(--shadow)]' : 'bg-paper'
                  }`}
                >
                  <span
                    className={`inline-flex aspect-square w-[clamp(2.5rem,4.2vw,5rem)] shrink-0 items-center justify-center rounded-full border-[3px] border-ink font-black tabular-nums ${LINE_BIG}`}
                    style={medal ? { backgroundColor: medal } : undefined}
                  >
                    {placement ?? '–'}
                  </span>
                  <TeamMark colorHex={row.colorHex} logoUrl={row.logoUrl} size={56} />
                  <span
                    className={`min-w-0 flex-1 truncate font-black uppercase leading-none tracking-tight ${TEAM_NAME}`}
                  >
                    {row.teamName}
                  </span>
                  <span className={`shrink-0 font-black leading-none tabular-nums ${TEAM_POINTS}`}>
                    {row.totalPoints}
                  </span>
                </li>
              );
            })}
          </ol>

          {remaining.games.length > 0 && remaining.perTeamMax > 0 && (
            <p className={`font-bold text-muted ${LINE_SMALL}`}>
              Up to {remaining.perTeamMax} points a team can still win &middot;{' '}
              {remaining.games.length} game{remaining.games.length === 1 ? '' : 's'} to go
            </p>
          )}
          {!anythingScored && (
            <p className={`font-bold text-muted ${LINE_SMALL}`}>
              No points yet. A game pays out when it is marked complete.
            </p>
          )}
        </section>

        <div className="flex flex-col gap-[1.5vw]">
          <section className="flex flex-col gap-[0.8vw]">
            <h2 className={`eyebrow ${PANEL_TITLE}`}>On now</h2>

            {queues.length === 0 ? (
              <p className={`rounded-xl border-2 border-dashed border-rule p-[1vw] text-muted ${LINE_SMALL}`}>
                Nothing is on yet.
              </p>
            ) : (
              <ul className="grid gap-[0.8vw] sm:grid-cols-2">
                {queues.map((queue) => (
                  <li
                    key={queue.station}
                    className={`rounded-xl border-[3px] p-[1vw] ${
                      queue.nowPlaying ? 'border-ink bg-foam' : 'border-rule'
                    }`}
                  >
                    <p className={`font-black uppercase tracking-wide text-amber ${LINE_SMALL}`}>
                      {queue.station}
                    </p>
                    <StationLines now={queue.nowPlaying} next={queue.onDeck} />
                  </li>
                ))}
              </ul>
            )}
          </section>

          {feed.length > 0 && (
            <section className="flex flex-col gap-[0.8vw]">
              <h2 className={`eyebrow ${PANEL_TITLE}`}>Latest results</h2>
              <ul className="flex flex-col rounded-xl border-[3px] border-ink bg-paper px-[1vw]">
                {feed.map((item) => {
                  const when = timeAgo(item.completedAt, now);
                  return (
                    <li
                      key={item.matchId}
                      className="flex items-center gap-[1vw] border-b border-rule py-[0.6vw] last:border-b-0"
                    >
                      <span
                        aria-hidden
                        className="swatch"
                        style={{ backgroundColor: item.winnerColor }}
                      />
                      <span className="min-w-0 flex-1">
                        <span className={`block truncate font-black leading-tight ${LINE_SMALL}`}>
                          {feedHeadline(item)}
                        </span>
                        <span className="block text-sm font-bold uppercase tracking-wide text-muted">
                          {item.gameName}
                          {when && <> &middot; {when}</>}
                        </span>
                      </span>
                      {item.score && (
                        <span className={`shrink-0 font-black tabular-nums ${LINE_BIG}`}>
                          {item.score}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}

function StationLines({ now, next }: { now: QueueMatch | null; next: QueueMatch | null }) {
  // What is being played leads; with the table free, what is up next does.
  const lead = now ?? next;

  if (!lead) {
    return <p className={`text-muted ${LINE_SMALL}`}>Free</p>;
  }

  return (
    <>
      <p className={`font-black leading-tight ${LINE_BIG}`}>{describeSides(lead, 'full')}</p>
      <p className={`font-bold text-muted ${LINE_SMALL}`}>
        {lead.gameName} &middot; {now ? 'playing now' : 'up next'}
      </p>
      {now && next && (
        <p className={`mt-[0.4vw] border-t border-rule pt-[0.4vw] ${LINE_SMALL}`}>
          <span className="font-bold text-muted">Next: </span>
          {describeSides(next, 'full')}
        </p>
      )}
    </>
  );
}
