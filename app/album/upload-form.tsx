'use client';

import { useActionState, useRef, useState } from 'react';

import { keepValuesOnSubmit } from '@/app/keep-form';
import { ALBUM_CAPTION_MAX, ALBUM_MAX_BYTES, ALBUM_MAX_PER_PERSON } from '@/lib/album';

import { addAlbumPhoto, type AlbumState } from './actions';

const empty: AlbumState = { error: null, notice: null };

/*
 * Shrinks a photo in the browser before it is sent — SPEC.md §17.8, the same
 * idea as the profile photo picker (§9.3) with different numbers: a little
 * larger, because these are looked at rather than glanced at, and with a hard
 * byte ceiling it keeps trying to get under. Drawing to a canvas also drops
 * the EXIF block, so a phone's GPS coordinates never leave the phone.
 *
 * Always JPEG: these are photographs.
 */
const ATTEMPTS: { edge: number; quality: number }[] = [
  { edge: 1280, quality: 0.8 },
  { edge: 1280, quality: 0.65 },
  { edge: 1024, quality: 0.7 },
  { edge: 800, quality: 0.7 },
];

/** What the server accepts (lib/images.ts), for a photo sent without shrinking. */
const SENDABLE = ['image/jpeg', 'image/png', 'image/webp'];

async function shrink(file: File): Promise<File> {
  // createImageBitmap applies EXIF orientation, so phone photos are not sideways.
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });

  try {
    for (const attempt of ATTEMPTS) {
      const scale = Math.min(1, attempt.edge / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));

      const context = canvas.getContext('2d');
      if (!context) throw new Error('no 2d context');
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', attempt.quality),
      );
      if (blob && blob.size <= ALBUM_MAX_BYTES) {
        return new File([blob], 'photo.jpg', { type: 'image/jpeg' });
      }
    }
  } finally {
    bitmap.close();
  }

  throw new Error('still too big');
}

export function UploadForm({ used }: { used: number }) {
  const [state, formAction, pending] = useActionState<AlbumState, FormData>(addAlbumPhoto, empty);
  const left = Math.max(0, ALBUM_MAX_PER_PERSON - used);

  return (
    <form onSubmit={keepValuesOnSubmit(formAction)} className="card flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="section-title">Add a photo</h2>
        <span className="text-sm text-muted">
          {used} of {ALBUM_MAX_PER_PERSON} used
        </span>
      </div>

      {left === 0 ? (
        <p className="text-base">
          You have added {ALBUM_MAX_PER_PERSON}, which is the limit for one person. Photos you take
          down still count.
        </p>
      ) : (
        /*
          Re-keyed on each successful save, so the chosen photo and the caption
          clear for the next one. A refused save keeps both (app/keep-form.ts).
        */
        <Fields key={state.savedAt ?? 0} pending={pending} />
      )}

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
    </form>
  );
}

function Fields({ pending }: { pending: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onChange(event: React.ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0];
    if (!chosen) return;

    setBusy(true);
    setStatus('Shrinking…');
    try {
      const small = await shrink(chosen);
      const transfer = new DataTransfer();
      transfer.items.add(small);
      if (inputRef.current) inputRef.current.files = transfer.files;
      setPreview(URL.createObjectURL(small));
      setStatus(`Ready — ${Math.round(small.size / 1024)} KB`);
    } catch {
      /*
       * The browser could not shrink it — an old one without createImageBitmap,
       * say. A photo that is already small enough goes as it is, the same as
       * the profile photo picker does; the server still checks it. Anything
       * else is turned down here rather than sent to be refused.
       */
      if (chosen.size <= ALBUM_MAX_BYTES && SENDABLE.includes(chosen.type)) {
        setPreview(URL.createObjectURL(chosen));
        setStatus(`Could not shrink this one — sending as it is, ${Math.round(chosen.size / 1024)} KB`);
      } else {
        if (inputRef.current) inputRef.current.value = '';
        setPreview(null);
        setStatus('That photo could not be used. Try a different one.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex items-center gap-4">
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={preview}
            alt=""
            className="size-24 shrink-0 rounded-lg border-2 border-ink object-cover"
          />
        ) : (
          <div
            aria-hidden
            className="size-24 shrink-0 rounded-lg border-2 border-dashed border-rule"
          />
        )}

        <div className="flex flex-col gap-1">
          <label htmlFor="album-photo" className="btn w-fit cursor-pointer">
            {busy ? 'Working…' : preview ? 'Choose another' : 'Choose a photo'}
          </label>
          <input
            ref={inputRef}
            id="album-photo"
            name="photo"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={onChange}
            className="sr-only"
          />
          {status && <span className="text-sm text-muted">{status}</span>}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="album-caption" className="text-base font-semibold">
          Caption <span className="font-normal text-muted">(optional)</span>
        </label>
        <input
          id="album-caption"
          name="caption"
          type="text"
          maxLength={ALBUM_CAPTION_MAX}
          autoComplete="off"
          placeholder="The winning shot"
          className="field"
        />
      </div>

      <button type="submit" disabled={pending || busy || !preview} className="btn btn-primary">
        {pending ? 'Adding…' : 'Add to the album'}
      </button>
    </>
  );
}
