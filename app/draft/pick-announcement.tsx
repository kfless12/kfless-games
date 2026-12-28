'use client';

import { useEffect, useState } from 'react';

import { NO_PICK, pickAnnouncement, type PickMark } from '@/lib/draft-announce';

export type AnnouncedPick = {
  pickNumber: number;
  /** Who was picked: two picks can share a number across an undo. */
  playerId: string;
  round: number;
  playerName: string;
  nickname: string | null;
  photoUrl: string | null;
  teamName: string;
  teamColor: string;
  /** Pick 13 — SPEC.md §1.1. */
  isMisterIrrelevant: boolean;
};

/** Long enough to read from the back of the room, short enough not to be in the way. */
const ON_SCREEN_MS = 7000;

/**
 * "The pick is in" — SPEC.md §17.7. When a poll brings a new pick, every board
 * that is open says so, full screen, in the picking team's colour.
 *
 * It only ever follows a pick that arrived while the board was open: lib/
 * draft-announce.ts starts from whatever was already there, so opening the
 * board late does not replay the draft. A tap anywhere, or seven seconds,
 * takes it away — the captain who picks next must never be stuck behind it.
 */
export function PickAnnouncement({
  latest,
  totalPicks,
}: {
  /** The most recent pick, or null before the first. */
  latest: AnnouncedPick | null;
  totalPicks: number;
}) {
  const mark: PickMark = latest
    ? { pickNumber: latest.pickNumber, playerId: latest.playerId }
    : NO_PICK;

  const [seen, setSeen] = useState<PickMark>(mark);
  const [showing, setShowing] = useState<AnnouncedPick | null>(null);

  /*
   * Adjusted while rendering rather than in an effect: the board has to move
   * its mark in the same pass that it learns of the pick, or a second poll
   * arriving first would announce it twice.
   */
  if (mark.pickNumber !== seen.pickNumber || mark.playerId !== seen.playerId) {
    const next = pickAnnouncement(seen, mark);
    setSeen(next.seen);
    // An undo also withdraws the announcement of the pick it undid.
    setShowing(next.announce ? latest : null);
  }

  useEffect(() => {
    if (!showing) return;

    const timer = setTimeout(() => setShowing(null), ON_SCREEN_MS);
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setShowing(null);
    }
    window.addEventListener('keydown', onKey);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [showing]);

  if (!showing) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      onClick={() => setShowing(null)}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/90 p-5"
    >
      <div
        className="pick-pop w-full max-w-sm rounded-2xl border-[4px] border-paper bg-paper p-5 text-center text-ink"
        style={{ borderTopColor: showing.teamColor, borderTopWidth: 18 }}
      >
        <p className="eyebrow">
          {showing.isMisterIrrelevant ? 'And with the final pick' : 'The pick is in'}
        </p>

        <div className="mt-3 flex justify-center">
          {showing.photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={showing.photoUrl} alt="" className="team-logo size-28 rounded-full" />
          ) : (
            <span
              aria-hidden
              className="size-28 rounded-full border-[3px] border-dashed border-rule"
            />
          )}
        </div>

        <p className="display mt-3 break-words text-[2.2rem]">{showing.playerName}</p>
        {showing.nickname && (
          <p className="mt-1 text-lg text-muted">&ldquo;{showing.nickname}&rdquo;</p>
        )}

        {showing.isMisterIrrelevant && (
          <p className="mt-2">
            <span className="chip chip-amber">Mister Irrelevant</span>
          </p>
        )}

        <p className="mt-4 flex items-center justify-center gap-2 text-xl font-black">
          <span aria-hidden className="swatch" style={{ backgroundColor: showing.teamColor }} />
          {showing.teamName}
        </p>
        <p className="mt-1 text-sm font-bold uppercase tracking-widest text-muted">
          Pick {showing.pickNumber} of {totalPicks} &middot; Round {showing.round}
        </p>

        {/* A real button for the tap target and the keyboard; the backdrop takes a tap too. */}
        <button type="button" className="btn btn-primary mt-5 w-full">
          OK
        </button>
      </div>
    </div>
  );
}
