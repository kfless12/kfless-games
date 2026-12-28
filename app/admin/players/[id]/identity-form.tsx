'use client';

import { useActionState } from 'react';

import { savePlayerIdentity } from '@/app/admin/actions';
import { keepValuesOnSubmit } from '@/app/keep-form';
import { type AdminActionState, emptyAdminState } from '@/app/admin/state';

/**
 * Name and email, for the admin to put right. They come from the seed, and
 * until this existed the only way to fix a typo in one was to re-seed — which
 * wipes every card and re-issues every link.
 */
export function IdentityForm({
  playerId,
  fullName,
  email,
}: {
  playerId: string;
  fullName: string;
  email: string;
}) {
  const [state, formAction, pending] = useActionState<AdminActionState, FormData>(
    savePlayerIdentity,
    emptyAdminState,
  );

  return (
    <form onSubmit={keepValuesOnSubmit(formAction)} className="card flex flex-col gap-4">
      <input type="hidden" name="playerId" value={playerId} />

      <div>
        <h2 className="section-title">Name and email</h2>
        <p className="mt-1 text-base text-muted">
          Only you can change these. Their link, code, team and card stay as they are.
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="fullName" className="text-base font-semibold">
          Full name
        </label>
        <input
          id="fullName"
          name="fullName"
          type="text"
          required
          maxLength={80}
          autoComplete="off"
          defaultValue={fullName}
          className="field"
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="email" className="text-base font-semibold">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          inputMode="email"
          required
          maxLength={200}
          autoComplete="off"
          autoCapitalize="none"
          defaultValue={email}
          className="field"
        />
        <span className="text-sm text-muted">Where their join link gets sent.</span>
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

      <button type="submit" disabled={pending} className="btn btn-primary">
        {pending ? 'Saving…' : 'Save name and email'}
      </button>
    </form>
  );
}
