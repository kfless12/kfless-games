import Link from 'next/link';

import { AnnouncementBanner } from '@/app/announcement-banner';
import { Poller } from '@/app/poller';
import { isAdmin, requireIdentity } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { readEventState } from '@/lib/draft-state';
import { authorizeSubmission } from '@/lib/engine/submit';
import { authorizeQueueStart, buildStationQueues, startableMatchIds } from '@/lib/queue';
import { loadQueueMatches } from '@/lib/queue-db';

import { PageHeader } from '@/app/ui';

import { QueueView } from './queue-view';

export const dynamic = 'force-dynamic';

/**
 * The full queue, every station. SPEC.md §7.1 and §11's nav.
 *
 * Credential required (§3.4). Read-only for a plain player: the start and
 * bump controls are gated separately below.
 */
export default async function QueuePage() {
  const identity = await requireIdentity();

  // One handle for both reads — lib/db/index.ts.
  const db = getDb();
  const [matches, eventState] = await Promise.all([loadQueueMatches(db), readEventState(db)]);
  const queues = buildStationQueues(matches);
  const admin = isAdmin(identity);

  /*
   * Which matches this viewer may start. Cosmetic only: app/queue/actions.ts
   * re-checks every call, because a hidden button is not a control.
   */
  /*
   * Startable = on deck at a free station (SPEC.md §7.1), plus whatever is
   * already under way so it can be un-started.
   *
   * Who may touch it comes from authorizeQueueStart — the same function the
   * action uses, not a second copy of the rule. §7.1 now allows the admin or
   * ANY team captain, not only a captain playing in the match, and when this
   * page kept its own version the button and the action disagreed.
   */
  const startable = new Set(startableMatchIds(queues));
  const playing = matches.filter((match) => match.status === 'IN_PROGRESS').map((m) => m.id);

  const mayStart = authorizeQueueStart(identity).allowed;
  const canStart = mayStart ? [...startable, ...playing] : [];

  /*
   * Which matches this viewer may report, so the button says "Report result"
   * only to someone who can. It said so to everybody, and for most of them it
   * led to a page with no form on it. Same function the submission itself uses
   * (SPEC.md §8) — a heat is the exception, which only the admin records
   * (§6.4), and reportFfaResult enforces that separately.
   */
  const canReport = matches
    .filter((match) =>
      match.bracket === 'HEAT'
        ? admin
        : authorizeSubmission({
            identity,
            entriesInMatch: match.sides
              .filter((side) => side.teamId !== null)
              .map((side) => ({ teamId: side.teamId!, playerIds: side.playerIds })),
            captainTeamId: identity.teamId,
            wholeTeamGame: match.wholeTeamGame,
          }).allowed,
    )
    .map((match) => match.id);

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-5 px-4 py-6">
      <PageHeader
        eyebrow="What's on right now"
        title="Queue"
        action={
          <Link href="/" className="btn btn-quiet">
            Home
          </Link>
        }
      />

      <Poller intervalMs={10_000} />

      <AnnouncementBanner
        text={eventState?.announcement}
        postedAt={eventState?.announcementAt}
        now={new Date()}
      />

      <QueueView
        queues={queues}
        viewer={{ personId: identity.personId, teamId: identity.teamId }}
        canStart={canStart}
        canReport={canReport}
        isAdmin={admin}
      />
    </main>
  );
}
