'use client';

import { useActionState, useState } from 'react';

import { draftOrder } from '@/lib/draft';

import { setDraftOrder } from './actions';
import { type DraftActionState, emptyDraftState } from './state';

export type OrderTeam = { id: string; name: string; colorHex: string; captainName: string };

/**
 * SPEC.md §5.1: the admin enters the pick order by hand. It is decided offline
 * and there is deliberately no randomizer (§12) — this only records it.
 *
 * Up and down buttons rather than drag-and-drop, for the same reason as the
 * finishing-order form: dragging on a phone, one-handed, is not a serious input
 * method. Each row shows the picks that position gets, so the consequence of
 * the order — who takes pick 13 and the fifth player — is visible before saving.
 */
export function DraftOrderForm({ teams, totalPicks }: { teams: OrderTeam[]; totalPicks: number }) {
  const [state, formAction, pending] = useActionState<DraftActionState, FormData>(
    setDraftOrder,
    emptyDraftState,
  );
  const [order, setOrder] = useState<OrderTeam[]>(teams);

  function move(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= order.length) return;
    const next = [...order];
    [next[index], next[target]] = [next[target], next[index]];
    setOrder(next);
  }

  // Which picks each position gets, from the same function the draft runs on.
  const picksByPosition = new Map<number, number[]>();
  for (const slot of draftOrder(totalPicks, order.length)) {
    picksByPosition.set(slot.draftPosition, [
      ...(picksByPosition.get(slot.draftPosition) ?? []),
      slot.pickNumber,
    ]);
  }

  const changed = order.some((team, index) => team.id !== teams[index]?.id);

  return (
    <form action={formAction} className="card flex flex-col gap-3">
      <div>
        <h2 className="section-title">Pick order</h2>
        <p className="mt-1 text-base text-muted">
          Put the teams in the order you decided. It locks when the draft starts.
        </p>
      </div>

      <ol className="flex flex-col gap-2">
        {order.map((team, index) => {
          const picks = picksByPosition.get(index + 1) ?? [];
          return (
            <li key={team.id} className="card-quiet flex items-center gap-2 p-3">
              <input type="hidden" name="teamId" value={team.id} />
              <span className="w-6 shrink-0 text-lg font-black tabular-nums">{index + 1}</span>
              <span aria-hidden className="swatch" style={{ backgroundColor: team.colorHex }} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-black leading-tight">
                  {team.name}
                </span>
                <span className="block truncate text-sm text-muted">{team.captainName}</span>
                <span className="block text-sm tabular-nums text-muted">
                  Picks {picks.join(', ')}
                  {picks.includes(totalPicks) && picks.length > 0 && ' — the extra player'}
                </span>
              </span>
              <span className="flex shrink-0 gap-1">
                <button
                  type="button"
                  onClick={() => move(index, -1)}
                  disabled={index === 0}
                  aria-label={`Move ${team.name} earlier`}
                  className="size-11 rounded-lg border-2 border-ink text-lg font-black disabled:opacity-30"
                >
                  ↑
                </button>
                <button
                  type="button"
                  onClick={() => move(index, 1)}
                  disabled={index === order.length - 1}
                  aria-label={`Move ${team.name} later`}
                  className="size-11 rounded-lg border-2 border-ink text-lg font-black disabled:opacity-30"
                >
                  ↓
                </button>
              </span>
            </li>
          );
        })}
      </ol>

      {state.error && (
        <p role="alert" className="card-shout text-base font-bold">
          {state.error}
        </p>
      )}
      {state.notice && !changed && (
        <p role="status" className="card-hot text-base font-bold">
          {state.notice}
        </p>
      )}

      <button type="submit" disabled={pending || !changed} className="btn btn-primary w-full">
        {pending ? 'Saving…' : changed ? 'Save pick order' : 'Order saved'}
      </button>
    </form>
  );
}
