'use client';

import { useActionState } from 'react';

import { keepValuesOnSubmit } from '@/app/keep-form';

import { type AwardsState, setAwardsRevealed } from './actions';

const empty: AwardsState = { error: null, notice: null };

/** The admin's switch: show the awards to everyone, or take them back. */
export function RevealForm({ revealed }: { revealed: boolean }) {
  const [state, formAction, pending] = useActionState<AwardsState, FormData>(
    setAwardsRevealed,
    empty,
  );

  return (
    <form onSubmit={keepValuesOnSubmit(formAction)} className="flex flex-col gap-3">
      <input type="hidden" name="reveal" value={revealed ? '0' : '1'} />

      {state.error && (
        <p role="alert" className="card-shout text-base font-bold">
          {state.error}
        </p>
      )}
      {state.notice && (
        <p role="status" className="card-hot text-base font-bold text-ink">
          {state.notice}
        </p>
      )}

      <button
        type="submit"
        disabled={pending}
        className={revealed ? 'btn w-full' : 'btn btn-primary w-full'}
      >
        {pending ? 'Saving…' : revealed ? 'Hide the awards again' : 'Reveal to everyone'}
      </button>
    </form>
  );
}
