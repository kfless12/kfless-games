'use client';

import { type FormEvent, startTransition } from 'react';

/**
 * An `onSubmit` that sends a form to a `useActionState` action without letting
 * React clear the form afterwards.
 *
 * A form wired up as `<form action={formAction}>` is reset by React once the
 * action has run — and "has run" includes the action coming back with an error
 * in its state. So a refused save put every field back to what was last
 * stored: someone fills in a nickname, eight ratings and a scouting report on
 * their phone, the server turns the photo down, and all of it is gone, with
 * the error message sitting above an empty form. The same for a new game with
 * a typo in its points.
 *
 * Submitting by hand keeps what was typed. A form that should clear after a
 * *successful* save — "add a game" — does it deliberately, by changing its
 * `key`; see app/admin/games/game-form.tsx.
 */
export function keepValuesOnSubmit(dispatch: (formData: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => dispatch(formData));
  };
}
