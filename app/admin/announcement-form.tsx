'use client';

import { type FormEvent, startTransition, useActionState } from 'react';

import { saveAnnouncement } from '@/app/admin/actions';
import { type AdminActionState, emptyAdminState } from '@/app/admin/state';
import { ANNOUNCEMENT_MAX } from '@/lib/announcement';

/**
 * The announcement, for the admin to post or take down — SPEC.md §17.4.
 *
 * One form and one piece of state for both buttons, so there is one message
 * (see manageCredential in app/admin/actions.ts for why not two). Which button
 * was pressed is read off the submit event, and the form is sent by hand so
 * the words stay in the box afterwards: after "Take it down" they are still
 * there, and one tap on "Post" puts them back.
 */
export function AnnouncementForm({ current }: { current: string | null }) {
  const [state, formAction, pending] = useActionState<AdminActionState, FormData>(
    saveAnnouncement,
    emptyAdminState,
  );

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    formData.set('operation', submitter?.value === 'clear' ? 'clear' : 'post');
    startTransition(() => formAction(formData));
  }

  return (
    <form onSubmit={onSubmit} className="card flex flex-col gap-3">
      <div>
        <h2 className="section-title">Announcement</h2>
        <p className="mt-1 text-base text-muted">
          One short message on everyone&apos;s dashboard, the queue and the big screen.{' '}
          {current === null ? 'Nothing is up right now.' : 'This one is up now.'}
        </p>
      </div>

      <label htmlFor="announcement-text" className="sr-only">
        Announcement text
      </label>
      <textarea
        id="announcement-text"
        name="text"
        rows={3}
        maxLength={ANNOUNCEMENT_MAX}
        defaultValue={current ?? ''}
        placeholder="Lunch at 1. Beer pong finals at 3."
        className="field py-2"
      />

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

      <div className="flex flex-wrap gap-2">
        <button type="submit" value="post" disabled={pending} className="btn btn-primary flex-1">
          {pending ? 'Saving…' : current === null ? 'Post' : 'Replace'}
        </button>
        {current !== null && (
          <button type="submit" value="clear" disabled={pending} className="btn">
            Take it down
          </button>
        )}
      </div>
    </form>
  );
}
