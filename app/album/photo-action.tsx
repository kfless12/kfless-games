'use client';

import { useActionState } from 'react';

import { keepValuesOnSubmit } from '@/app/keep-form';

import { type AlbumState, changeAlbumPhoto } from './actions';

const empty: AlbumState = { error: null, notice: null };

/**
 * "Take down" or "Put back" for one photo. Whether it is offered is the page's
 * guess at what the server will allow; the server decides (lib/album.ts).
 */
export function PhotoAction({
  photoId,
  operation,
}: {
  photoId: string;
  operation: 'hide' | 'restore';
}) {
  const [state, formAction, pending] = useActionState<AlbumState, FormData>(
    changeAlbumPhoto,
    empty,
  );

  return (
    <form onSubmit={keepValuesOnSubmit(formAction)} className="flex flex-col gap-1">
      <input type="hidden" name="photoId" value={photoId} />
      <input type="hidden" name="operation" value={operation} />
      <button type="submit" disabled={pending} className="btn btn-quiet w-full text-sm">
        {pending ? 'Working…' : operation === 'hide' ? 'Take down' : 'Put back'}
      </button>
      {state.error && (
        <p role="alert" className="text-sm font-bold">
          {state.error}
        </p>
      )}
    </form>
  );
}
