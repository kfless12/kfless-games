'use client';

import { useState } from 'react';

import { signOut } from '@/app/join/actions';

/**
 * Sign out, with a second tap.
 *
 * It used to be a single button on the dashboard, next to the name everyone
 * looks at first. Signing out is cheap to do and annoying to undo — getting
 * back in means finding the email with the link, or asking the admin for the
 * six-digit code — so it sits at the bottom of this page and says so first.
 */
export function SignOut() {
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)} className="btn btn-quiet w-full">
        Sign out on this phone
      </button>
    );
  }

  return (
    <div role="alertdialog" aria-label="Confirm sign out" className="card-shout flex flex-col gap-2 p-3">
      <p className="text-base font-bold">
        Sign out? To get back in you need your link, or your 6-digit code from whoever is
        running the games.
      </p>
      <div className="flex flex-wrap gap-2">
        <form action={signOut} className="flex-1">
          <button type="submit" className="btn btn-shout w-full">
            Yes, sign out
          </button>
        </form>
        <button type="button" onClick={() => setConfirming(false)} className="btn btn-quiet">
          Stay signed in
        </button>
      </div>
    </div>
  );
}
