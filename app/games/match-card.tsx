'use client';

import { useState, useTransition } from 'react';

import { undoResult } from './actions';
import { emptyResultState } from './state';
import { usePendingSubmit } from './use-pending-submit';

export type MatchSide = {
  entryId: string | null;
  label: string | null;
  /** The short preview form — see lib/entries.ts and SPEC.md §7.4. */
  shortLabel: string | null;
  /**
   * Who is in this entry, as first names. Empty when nobody is assigned or the
   * whole team plays. "Team Two — B" does not say which two people that is, and
   * that is the question at the table.
   */
  players: string[];
  teamName: string | null;
  teamColor: string | null;
  score: number | null;
  isWinner: boolean | null;
};

export type MatchCardData = {
  id: string;
  bracket: string;
  round: number;
  slot: number;
  status: string;
  station: string | null;
  sides: MatchSide[];
};

/**
 * One match, with result entry when the viewer is allowed to report it.
 *
 * `canReport` only decides what renders. lib/engine/submit.ts re-checks on the
 * server — SPEC.md §8 names who may submit, and a hidden button is not a
 * control.
 */
export function MatchCard({
  match,
  canReport,
  label,
  anchor,
  focused = false,
  scoreHint,
}: {
  match: MatchCardData;
  canReport: boolean;
  label: string;
  /** The element id a link from the queue lands on. */
  anchor: string;
  /** True when a link from the queue pointed at this match. */
  focused?: boolean;
  /** Shown under the score boxes when the format has a rule about them. */
  scoreHint?: string;
}) {
  /*
   * Result entry goes through the pending queue rather than straight at the
   * server, so a dropped request is retried and the badge stays up until it
   * lands. SPEC.md §8.
   */
  const { pending, message, showMessage, saving, submit, retryNow, nextRetryInMs } =
    usePendingSubmit(match.id);
  /*
   * Undo is called directly rather than through useActionState, and its answer
   * goes into the page-wide message store. An undo moves this match from
   * "results" to "play now", which unmounts this card — and with it any state
   * that was holding "undone, along with 3 matches that depended on it".
   */
  const [undoPending, startUndo] = useTransition();

  function onUndo() {
    startUndo(async () => {
      const formData = new FormData();
      formData.set('matchId', match.id);
      const result = await undoResult(emptyResultState, formData);
      showMessage(result.error ?? result.notice);
    });
  }

  const complete = match.status === 'COMPLETE';
  const live = match.status === 'IN_PROGRESS';
  const playable = match.sides.length > 0 && match.sides.every((side) => side.entryId !== null);

  /*
   * The report form opens itself for the match that is under way and for the
   * one a queue link pointed at — those are the ones about to be reported.
   * Everything else waits behind a button: the admin can report anything, and
   * four open forms in a row pushed the bracket off the bottom of the phone.
   *
   * null means "nobody has touched it yet, follow the default".
   */
  const [formToggled, setFormToggled] = useState<boolean | null>(null);
  const formOpen = formToggled ?? (live || focused);

  const [editing, setEditing] = useState(false);
  /*
   * The winner this card was showing when the edit form was opened. Sent with
   * the edit so the server can refuse it if the result has changed since
   * (lib/engine/submit.ts). Captured at the tap rather than read at submit:
   * the page refreshes itself while the form is open, and by then the card
   * would be describing somebody else's change as what the editor had seen.
   */
  const [editBasis, setEditBasis] = useState<string | null>(null);
  const currentWinner = match.sides.find((side) => side.isWinner === true)?.entryId ?? null;
  /*
   * Undo asks first. SPEC.md §8 makes undo recursive — undoing an early bracket
   * match clears every later match that was decided by it — and it is held by
   * someone who has been drinking. A mis-tap there silently deletes most of a
   * tournament, so it takes two taps and the second one says what it will do.
   */
  const [confirmingUndo, setConfirmingUndo] = useState(false);

  // Only a bracket result cascades; a round robin or heat result stands alone.
  const isBracketMatch =
    match.bracket === 'WINNERS' || match.bracket === 'LOSERS' || match.bracket === 'GRAND_FINAL';

  /*
   * The grand-final reset is played only if the losers-bracket side wins the
   * grand final, so while it has no participants it is conditional rather than
   * pending. Labelling it "Waiting" makes a finished game look unfinished — and
   * mid-tournament it implies a match that is coming when it may never be.
   * Same treatment as the bracket view.
   */
  const conditional =
    match.bracket === 'GRAND_FINAL' &&
    match.round === 2 &&
    !complete &&
    match.sides.every((side) => side.entryId === null);

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);

    const winnerEntryId = String(formData.get('winnerEntryId') ?? '');
    if (!winnerEntryId) return;

    const scores: Record<string, number> = {};
    for (const [key, value] of formData.entries()) {
      if (!key.startsWith('score-')) continue;
      const raw = String(value).trim();
      if (!/^\d+$/.test(raw)) continue;
      scores[key.slice('score-'.length)] = Number(raw);
    }

    submit({
      matchId: match.id,
      winnerEntryId,
      scores,
      // What this card was showing, so the server can refuse the result if
      // somebody else got there first (lib/engine/submit.ts). A first report
      // is based on there being no result; an edit, on the one it opened on.
      basedOnWinnerEntryId: complete ? editBasis : null,
    });
    setEditing(false);
  }

  // "Played", not "Final": the last round of a bracket is titled Final, and a
  // round-one card wearing that word reads as if it were the final.
  const chip = complete
    ? { text: 'Played', className: 'chip chip-quiet' }
    : live
      ? { text: 'On now', className: 'chip chip-amber' }
      : playable
        ? { text: 'Ready', className: 'chip' }
        : conditional
          ? { text: 'If needed', className: 'chip chip-quiet' }
          : { text: 'Waiting', className: 'chip chip-quiet' };

  const showForm = canReport && playable && (complete ? editing : formOpen);

  return (
    <li
      id={anchor}
      className={`flex scroll-mt-4 flex-col gap-3 ${
        live ? 'card-hot' : `card-quiet ${!complete && playable ? 'border-ink' : ''}`
      } ${focused ? 'outline outline-[3px] outline-offset-2 outline-amber-bright' : ''}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-black uppercase tracking-widest text-muted">{label}</span>
        <span className={chip.className}>{chip.text}</span>
      </div>

      {conditional && (
        <p className="text-base font-bold text-muted">
          Only played if the losers side wins the grand final.
        </p>
      )}

      {!conditional && (
        <ul className="flex flex-col gap-1.5">
          {match.sides.map((side, index) => (
            <li
              key={side.entryId ?? `empty-${index}`}
              className="flex items-center justify-between gap-3 text-base"
            >
              <span className="flex min-w-0 items-center gap-2">
                {side.teamColor && (
                  <span aria-hidden className="swatch" style={{ backgroundColor: side.teamColor }} />
                )}
                <span className="min-w-0">
                  <span
                    className={`block leading-tight ${
                      side.isWinner
                        ? 'font-black'
                        : side.isWinner === false
                          ? 'text-muted'
                          : 'font-semibold'
                    }`}
                  >
                    {side.label ?? <span className="font-normal text-muted">Waiting…</span>}
                  </span>
                  {side.players.length > 0 && (
                    <span className="block text-sm leading-tight text-muted">
                      {side.players.join(' & ')}
                    </span>
                  )}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2 tabular-nums">
                {side.score !== null && <span className="font-bold">{side.score}</span>}
                {side.isWinner && <span aria-label="winner">✓</span>}
              </span>
            </li>
          ))}
        </ul>
      )}

      {/*
        SPEC.md §8: a persistent badge until the result actually lands. It says
        how many tries it has had, so a long silence reads as a connection
        problem rather than as the app having eaten the score.
      */}
      {pending && (
        <div role="status" className="card-shout flex flex-col gap-2 p-3">
          <p className="text-base font-bold">
            Not saved yet — will keep trying
            {pending.attempts > 0 &&
              ` (${pending.attempts} ${pending.attempts === 1 ? 'try' : 'tries'})`}
          </p>
          <p className="text-sm">
            {pending.lastError ?? 'Sending…'}
            {pending.attempts > 0 &&
              nextRetryInMs > 0 &&
              ` · next try within ${Math.round(nextRetryInMs / 1000)}s`}
          </p>
          <button type="button" onClick={retryNow} className="btn btn-primary">
            Try now
          </button>
        </div>
      )}

      {message && (
        <div role="status" className="card-hot flex items-start justify-between gap-3">
          <p className="text-base font-bold">{message}</p>
          {/* It outlives the action that caused it, so it needs a way to go. */}
          <button
            type="button"
            onClick={() => showMessage(null)}
            aria-label="Dismiss this message"
            className="btn btn-quiet -my-1 shrink-0 px-3"
          >
            OK
          </button>
        </div>
      )}

      {/* The way in to the form, for a match nobody has reported yet. */}
      {canReport && playable && !complete && !formOpen && (
        <button
          type="button"
          onClick={() => setFormToggled(true)}
          className="btn btn-primary w-full"
        >
          Report result
        </button>
      )}

      {showForm && (
        <form onSubmit={onSubmit} className="flex flex-col gap-3 border-t-2 border-rule pt-3">
          <input type="hidden" name="matchId" value={match.id} />

          <fieldset className="flex flex-col gap-2">
            <legend className="text-base font-black uppercase tracking-wide">Who won?</legend>
            {match.sides.map((side) =>
              side.entryId ? (
                <label key={side.entryId} className="flex min-h-11 items-center gap-3 text-base">
                  <input
                    type="radio"
                    name="winnerEntryId"
                    value={side.entryId}
                    defaultChecked={side.isWinner === true}
                    required
                    className="size-6 shrink-0 accent-[var(--amber)]"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold leading-tight">{side.label}</span>
                    {side.players.length > 0 && (
                      <span className="block text-sm leading-tight text-muted">
                        {side.players.join(' & ')}
                      </span>
                    )}
                  </span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={999}
                    name={`score-${side.entryId}`}
                    defaultValue={side.score ?? ''}
                    placeholder="score"
                    aria-label={`Score for ${side.label}`}
                    className="field w-20 shrink-0 px-2 text-center"
                  />
                </label>
              ) : null,
            )}
          </fieldset>

          <p className="text-sm text-muted">
            {scoreHint ?? 'Scores are optional — the winner is what counts.'}
          </p>

          {/*
            Changing the winner of a bracket match is as far-reaching as undoing
            it: whoever went through in their place has to come back out. It is
            said here, before the button, because the save itself does not ask.
          */}
          {complete && isBracketMatch && (
            <p className="text-sm font-bold">
              Changing who won clears every later match that depended on this one. Changing only
              the scores does not.
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={saving} className="btn btn-primary flex-1">
              {saving ? 'Saving…' : complete ? 'Save change' : 'Save result'}
            </button>
            <button
              type="button"
              onClick={() => (complete ? setEditing(false) : setFormToggled(false))}
              className="btn btn-quiet"
            >
              Cancel
            </button>
          </div>

          {/*
            Undo lives inside the edit panel, not next to the result. It used
            to sit on every finished card as a second full-size button, and
            there are fourteen of those on a played-out bracket.
          */}
          {complete && !confirmingUndo && (
            <button
              type="button"
              onClick={() => setConfirmingUndo(true)}
              className="btn btn-quiet w-full"
            >
              Undo this result instead
            </button>
          )}
        </form>
      )}

      {canReport && complete && !editing && (
        <button
          type="button"
          onClick={() => {
            setEditing(true);
            setEditBasis(currentWinner);
            setConfirmingUndo(false);
          }}
          className="btn btn-quiet self-start"
        >
          Fix this result
        </button>
      )}

      {canReport && complete && editing && confirmingUndo && (
        <div
          role="alertdialog"
          aria-label="Confirm undo"
          className="card-shout flex flex-col gap-2 p-3"
        >
          <p className="text-base font-bold">
            Undo this result?
            {isBracketMatch
              ? ' Every later match decided by it gets cleared too.'
              : ' The points for this game get recomputed.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onUndo}
              disabled={undoPending}
              className="btn btn-shout flex-1"
            >
              {undoPending ? 'Undoing…' : 'Yes, undo'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmingUndo(false)}
              className="btn btn-quiet"
            >
              Keep it
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
