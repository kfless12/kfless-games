'use client';

import Link from 'next/link';
import { useActionState, useMemo, useState } from 'react';

import type { DraftPlayer } from '@/lib/draft-state';
import { RATING_FIELDS } from '@/lib/profile';

import { makePick } from './actions';
import { type DraftActionState, emptyDraftState } from './state';

type SortKey = 'name' | 'overall' | (typeof RATING_FIELDS)[number]['key'];

function overall(player: DraftPlayer): number {
  const values = RATING_FIELDS.map(({ key }) => player.ratings[key]).filter(
    (v): v is number => typeof v === 'number',
  );
  if (values.length === 0) return 0;
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

/**
 * The player pool. SPEC.md §5.3: searchable, sortable cards showing photo,
 * name, nickname, and scouting ratings.
 *
 * `canPick` only controls whether the button renders. The action re-checks on
 * the server — SPEC.md §5.2 is explicit that the UI is not the control.
 */
export function PlayerPool({
  pool,
  canPick,
  pickingFor,
  pickNumber,
}: {
  pool: DraftPlayer[];
  canPick: boolean;
  pickingFor: string | null;
  /** The pick on the clock as this board shows it. Sent back with the pick. */
  pickNumber: number | null;
}) {
  const [state, formAction, pending] = useActionState<DraftActionState, FormData>(
    makePick,
    emptyDraftState,
  );
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('overall');
  /*
   * A pick takes two taps. The pool is a long list of cards with a full-width
   * button on every one, scrolled by thumb, and a pick cannot be taken back by
   * the captain who made it — only the admin can undo. The first tap asks; the
   * second names the player and the team it is about to commit.
   */
  const [confirming, setConfirming] = useState<{
    playerId: string;
    /** The pick on the clock when the first tap landed. */
    pickNumber: number | null;
  } | null>(null);
  /*
   * The question is only still open while the board is where it was when it
   * was asked. This page refreshes every five seconds, and the team and pick
   * number in the dialog used to follow it: open "draft Sam to Team One with
   * pick 4", let somebody else make pick 4, and the same dialog quietly became
   * "to Team Two with pick 5" with the Yes button still live — and still
   * passing the server's check, because the hidden pick number had moved with
   * it. If the clock has moved, the question is withdrawn and has to be asked
   * again.
   */
  const armedFor =
    confirming !== null && confirming.pickNumber === pickNumber ? confirming.playerId : null;
  /** The player the last submitted pick was for, so a refusal shows on their card. */
  const [submitted, setSubmitted] = useState<string | null>(null);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = needle
      ? pool.filter(
          (p) =>
            p.fullName.toLowerCase().includes(needle) ||
            (p.nickname ?? '').toLowerCase().includes(needle) ||
            (p.hometown ?? '').toLowerCase().includes(needle),
        )
      : pool;

    return [...filtered].sort((a, b) => {
      if (sort === 'name') return a.fullName.localeCompare(b.fullName);
      if (sort === 'overall') return overall(b) - overall(a);
      return (b.ratings[sort] ?? -1) - (a.ratings[sort] ?? -1);
    });
  }, [pool, query, sort]);

  return (
    <section id="pool" className="flex scroll-mt-4 flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="section-title">In the pool ({pool.length})</h2>
      </div>

      {state.error && (
        <p role="alert" className="card-shout text-base font-bold">
          {state.error}
        </p>
      )}
      {state.notice && (
        <p role="status" className="card-hot text-base font-bold">
          {state.notice}
        </p>
      )}

      {/*
        Search and sort only once there is something to search. After the last
        pick the pool is empty for the rest of the event, and leaving two dead
        controls on the page reads as a section that failed to load.
      */}
      {pool.length > 0 && (
        <>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search name, nickname, hometown"
            aria-label="Search the player pool"
            className="field"
          />

          <label className="flex items-center gap-2 text-base">
            <span className="font-black uppercase tracking-wide">Sort</span>
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value as SortKey)}
              className="field flex-1"
            >
              <option value="overall">Overall (self-reported)</option>
              <option value="name">Name</option>
              {RATING_FIELDS.map(({ key, label }) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </>
      )}

      {shown.length === 0 && (
        <p className="text-base text-muted">
          {pool.length === 0 ? 'Everyone has been drafted.' : 'Nobody matches that.'}
        </p>
      )}

      <ul className="flex flex-col gap-3">
        {shown.map((player) => (
          <li key={player.id} className="card-quiet">
            <div className="flex items-start gap-3">
              {player.photoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={player.photoUrl} alt="" className="team-logo size-16 rounded-full" />
              ) : (
                <div aria-hidden className="size-16 shrink-0 rounded-full border-2 border-dashed border-rule" />
              )}

              <div className="min-w-0 flex-1">
                <p className="text-lg font-black leading-tight">
                  <Link href={`/players/${player.id}`} className="underline">
                    {player.fullName}
                  </Link>
                </p>
                {player.nickname && (
                  <p className="text-base text-muted">&ldquo;{player.nickname}&rdquo;</p>
                )}
                <p className="mt-1"><span className="chip chip-amber">{overall(player)} OVR</span></p>
              </div>
            </div>

            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              {RATING_FIELDS.map(({ key, label }) => (
                <div key={key} className="flex justify-between gap-2 border-b border-rule pb-0.5">
                  <dt className="text-muted">{label}</dt>
                  <dd className="font-bold tabular-nums">{player.ratings[key] ?? '—'}</dd>
                </div>
              ))}
            </dl>

            {player.scoutingReport && (
              <p className="mt-3 text-base italic text-muted">{player.scoutingReport}</p>
            )}

            {canPick && armedFor !== player.id && (
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setConfirming({ playerId: player.id, pickNumber });
                  setSubmitted(null);
                }}
                className="btn btn-primary mt-3 w-full text-lg"
              >
                Draft{pickingFor ? ` to ${pickingFor}` : ''}
              </button>
            )}

            {canPick && armedFor === player.id && (
              <div
                role="alertdialog"
                aria-label={`Confirm drafting ${player.fullName}`}
                className="card-shout mt-3 flex flex-col gap-2 p-3"
              >
                <p className="text-base font-bold">
                  Draft {player.fullName}
                  {pickingFor ? ` to ${pickingFor}` : ''}
                  {pickNumber !== null ? ` with pick ${pickNumber}` : ''}? Only the admin can
                  undo a pick.
                </p>
                {/*
                  A refusal — the board moved on, somebody else took them —
                  shown here as well as at the top of the pool, which is
                  several screens away by the time anyone is this far down.
                */}
                {submitted === player.id && state.error && !pending && (
                  <p role="alert" className="text-base font-bold text-amber-bright">
                    {state.error}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <form
                    action={formAction}
                    onSubmit={() => setSubmitted(player.id)}
                    className="flex-1"
                  >
                    <input type="hidden" name="playerId" value={player.id} />
                    {/* Refused server-side if the board has moved on since. */}
                    {pickNumber !== null && (
                      <input type="hidden" name="expectedPick" value={pickNumber} />
                    )}
                    <button type="submit" disabled={pending} className="btn btn-primary w-full">
                      {pending ? 'Drafting…' : 'Yes, draft'}
                    </button>
                  </form>
                  <button
                    type="button"
                    onClick={() => setConfirming(null)}
                    className="btn btn-quiet"
                  >
                    Not yet
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
