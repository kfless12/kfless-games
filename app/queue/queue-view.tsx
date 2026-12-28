'use client';

import { useActionState } from 'react';
import Link from 'next/link';

import { matchHref } from '@/lib/game-view';
import {
  describeSides,
  isViewersMatch,
  isViewersSide,
  type QueueMatch,
  type QueueSlotName,
  type QueueViewer,
  type StationQueue,
} from '@/lib/queue';

import { queueAction } from './actions';
import { emptyQueueState, type QueueActionState } from './state';

const SLOT_LABELS: Record<QueueSlotName, string> = {
  NOW_PLAYING: 'Now playing',
  ON_DECK: 'On deck',
  IN_THE_HOLE: 'In the hole',
};

export function QueueView({
  queues,
  viewer,
  canStart,
  canReport,
  isAdmin,
}: {
  queues: StationQueue[];
  /** Who is looking, so their own side can be marked (SPEC.md §7.4). */
  viewer: QueueViewer;
  /** Match ids this viewer may start. Server re-checks regardless. */
  canStart: string[];
  /** Match ids this viewer may report. Decides a button's wording, nothing else. */
  canReport: string[];
  isAdmin: boolean;
}) {
  const [state, dispatch, pending] = useActionState<QueueActionState, FormData>(
    queueAction,
    emptyQueueState,
  );

  const message = state.error ?? state.notice;

  if (queues.length === 0) {
    return (
      <p className="card-quiet border-dashed text-base text-muted">
        Nothing is queued. Matches appear here the moment a game is scheduled.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {message && (
        <p role="status" className="card-hot text-base font-bold">
          {message}
        </p>
      )}

      {queues.map((queue) => {
        const bumped = [queue.nowPlaying, queue.onDeck, queue.inTheHole, ...queue.waiting].some(
          (match) => match?.queuePosition !== null && match !== null,
        );

        /*
         * Now playing and on deck are always drawn, empty or not: "nothing on"
         * and "nobody waiting" are both things someone walking up to the table
         * wants to know. An empty in-the-hole says nothing on deck did not
         * already say, so it is left out.
         */
        const slots: [QueueSlotName, QueueMatch | null][] = [
          ['NOW_PLAYING', queue.nowPlaying],
          ['ON_DECK', queue.onDeck],
        ];
        if (queue.inTheHole) slots.push(['IN_THE_HOLE', queue.inTheHole]);

        return (
          <section key={queue.station} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b-[3px] border-ink pb-1">
              <h2 className="section-title">{queue.station}</h2>
              {isAdmin && bumped && (
                <form action={dispatch}>
                  <input type="hidden" name="op" value="clear-bumps" />
                  <input type="hidden" name="station" value={queue.station} />
                  <button type="submit" disabled={pending} className="btn btn-quiet">
                    Clear bumps
                  </button>
                </form>
              )}
            </div>

            <ul className="flex flex-col gap-2">
              {slots.map(([slot, match]) => (
                <QueueRow
                  key={slot}
                  slot={slot}
                  match={match}
                  viewer={viewer}
                  canStart={match ? canStart.includes(match.id) : false}
                  canReport={match ? canReport.includes(match.id) : false}
                  isAdmin={isAdmin}
                  dispatch={dispatch}
                  pending={pending}
                />
              ))}
            </ul>

            {queue.waiting.length > 0 && (
              <details className="card-quiet disclosure">
                <summary>{queue.waiting.length} more waiting</summary>
                <ul className="mt-2 flex flex-col">
                  {queue.waiting.map((match) => (
                    <li
                      key={match.id}
                      className="flex min-h-11 items-center justify-between gap-3 border-t border-rule py-1 text-base"
                    >
                      <span className="min-w-0">
                        <span
                          className={`block leading-tight ${isViewersMatch(match, viewer) ? 'font-black' : ''}`}
                        >
                          {describeSides(match)}
                        </span>
                        <span className="block text-sm text-muted">
                          {match.gameName} &middot; {roundLabel(match)}
                          {match.queuePosition !== null && ' · bumped'}
                        </span>
                      </span>
                      {isAdmin && match.queuePosition === null && (
                        <form action={dispatch} className="shrink-0">
                          <input type="hidden" name="op" value="bump" />
                          <input type="hidden" name="matchId" value={match.id} />
                          <button type="submit" disabled={pending} className="btn btn-quiet">
                            Bump
                          </button>
                        </form>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        );
      })}
    </div>
  );
}

function QueueRow({
  slot,
  match,
  viewer,
  canStart,
  canReport,
  isAdmin,
  dispatch,
  pending,
}: {
  slot: QueueSlotName;
  match: QueueMatch | null;
  viewer: QueueViewer;
  canStart: boolean;
  canReport: boolean;
  isAdmin: boolean;
  dispatch: (formData: FormData) => void;
  pending: boolean;
}) {
  if (!match) {
    // An empty slot is drawn quietly — a heavy box around nothing pulls the eye
    // to the one thing on the page with no information in it.
    return (
      <li className="card-quiet border-dashed py-3">
        <p className="text-xs font-black uppercase tracking-widest text-muted">
          {SLOT_LABELS[slot]}
        </p>
        <p className="mt-0.5 text-base text-muted">
          {slot === 'NOW_PLAYING' ? 'Nothing on' : 'Nobody waiting'}
        </p>
      </li>
    );
  }

  const hot = slot === 'NOW_PLAYING';
  const inProgress = match.status === 'IN_PROGRESS';

  /*
   * Straight to the match, not the top of its game. A heat is the exception:
   * it has no match card, only the admin's finishing-order form, so its link
   * goes to the game.
   */
  const href =
    match.bracket === 'HEAT' ? `/games/${match.gameId}` : matchHref(match.gameId, match.id);

  return (
    <li className={hot ? 'card-hot' : 'card-quiet'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={`chip ${hot ? 'chip-amber' : 'chip-quiet'}`}>{SLOT_LABELS[slot]}</p>
        <p className="text-xs font-bold uppercase tracking-wide text-muted">
          {match.gameName} &middot; {roundLabel(match)}
          {match.queuePosition !== null && ' · bumped'}
        </p>
      </div>

      <ul className="mt-2 flex flex-col gap-1">
        {match.sides.map((side, index) => (
          <li key={side.entryId ?? index} className="flex items-center gap-2 text-lg">
            {side.teamColor && (
              <span aria-hidden className="swatch" style={{ backgroundColor: side.teamColor }} />
            )}
            {/* Marked by person, not by team — see isViewersSide. */}
            <span
              className={
                isViewersSide(match, side, viewer) ? 'font-black underline decoration-2' : ''
              }
            >
              {side.shortLabel ?? <span className="text-muted">Waiting…</span>}
            </span>
          </li>
        ))}
      </ul>

      <div className="mt-3 flex flex-wrap gap-2">
        {/* Only the on-deck row offers Start; the action enforces it too. */}
        {match.status === 'READY' && canStart && slot === 'ON_DECK' && (
          <form action={dispatch}>
            <input type="hidden" name="op" value="start" />
            <input type="hidden" name="matchId" value={match.id} />
            <button type="submit" disabled={pending} className="btn btn-primary">
              Start
            </button>
          </form>
        )}

        {/*
          "Report result" only for someone who can report it. Everyone else
          gets the same link under a name that does not promise a form.
        */}
        <Link href={href} className={inProgress && canReport ? 'btn btn-shout' : 'btn'}>
          {inProgress && canReport ? 'Report result' : 'Open game'}
        </Link>

        {inProgress && canStart && (
          <form action={dispatch}>
            <input type="hidden" name="op" value="unstart" />
            <input type="hidden" name="matchId" value={match.id} />
            <button type="submit" disabled={pending} className="btn btn-quiet">
              Undo start
            </button>
          </form>
        )}

        {/*
          Bump is for jumping the queue, so not on the on-deck row: that match
          is next already, and bumping it only left a stray "bumped" behind.
        */}
        {isAdmin && slot === 'IN_THE_HOLE' && match.queuePosition === null && (
          <form action={dispatch}>
            <input type="hidden" name="op" value="bump" />
            <input type="hidden" name="matchId" value={match.id} />
            <button type="submit" disabled={pending} className="btn btn-quiet">
              Bump
            </button>
          </form>
        )}
      </div>
    </li>
  );
}

function roundLabel(match: QueueMatch): string {
  switch (match.bracket) {
    case 'WINNERS':
      // A single elimination has no losers bracket to tell it apart from.
      return match.gameFormat === 'SINGLE_ELIM'
        ? `Round ${match.round}`
        : `Winners round ${match.round}`;
    case 'LOSERS':
      return `Losers round ${match.round}`;
    case 'GRAND_FINAL':
      return match.round === 2 ? 'Grand final reset' : 'Grand final';
    case 'RR':
      return `Round ${match.round}`;
    default:
      return 'Heat';
  }
}
