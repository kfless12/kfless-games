'use server';

import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';

import {
  ALBUM_MAX_BYTES,
  albumImageProblem,
  authorizeAlbumChange,
  authorizeAlbumUpload,
  parseCaption,
} from '@/lib/album';
import { addAlbumPhotoRow } from '@/lib/album-db';
import { recordAudit } from '@/lib/audit';
import { identify } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { albumPhotos } from '@/lib/db/schema';
import { checkImage, describeRejection } from '@/lib/images';
import { isUuid } from '@/lib/uuid';

export type AlbumState = { error: string | null; notice: string | null; savedAt?: number };

function fail(error: string): AlbumState {
  return { error, notice: null };
}

/**
 * Adds a photo to the album — SPEC.md §17.8. Any signed-in guest, up to the
 * limit. The browser has resized it; none of that is trusted: the format and
 * size are read from the bytes (lib/images.ts), the album's tighter caps are
 * applied on top (lib/album.ts), and the per-person limit is enforced inside
 * the transaction that stores it.
 */
export async function addAlbumPhoto(_previous: AlbumState, formData: FormData): Promise<AlbumState> {
  const identity = await identify();
  // The same wording and the same refusal as the limit, before any bytes are read.
  const signedIn = authorizeAlbumUpload({ signedIn: identity !== null, existing: 0 });
  if (!identity || !signedIn.allowed) return fail(signedIn.allowed ? 'Sign in first.' : signedIn.reason);

  const caption = parseCaption(formData.get('caption'));
  if (!caption.ok) return fail(caption.error);

  const file = formData.get('photo');
  if (!(file instanceof File) || file.size === 0) return fail('Choose a photo first.');

  // Before buffering it: a client that skipped the resize is refused here.
  if (file.size > ALBUM_MAX_BYTES) {
    return fail(albumImageProblem({ byteSize: file.size, width: 1, height: 1 }) ?? 'Too big.');
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = checkImage(bytes);
  if (!check.ok) return fail(describeRejection(check.reason));

  const problem = albumImageProblem({
    byteSize: bytes.length,
    width: check.info.width,
    height: check.info.height,
  });
  if (problem) return fail(problem);

  const db = getDb();
  const stored = await addAlbumPhotoRow(
    { uploadedBy: identity.personId, bytes, info: check.info, caption: caption.caption },
    db,
  );
  if (!stored.ok) return fail(stored.error);

  // After the transaction, never inside it — lib/db/index.ts.
  await recordAudit(
    {
      actor: identity,
      action: 'album.add',
      targetType: 'album_photo',
      targetId: stored.id,
      after: { caption: caption.caption, bytes: bytes.length },
    },
    db,
  );

  revalidatePath('/album');
  return { error: null, notice: 'Added to the album.', savedAt: Date.now() };
}

/**
 * Takes a photo down, or puts it back. Who may do which is decided by
 * authorizeAlbumChange in lib/album.ts, on what the database says about the
 * photo — never on which buttons the page happened to draw.
 */
export async function changeAlbumPhoto(
  _previous: AlbumState,
  formData: FormData,
): Promise<AlbumState> {
  const identity = await identify();

  const photoId = String(formData.get('photoId') ?? '');
  if (!isUuid(photoId)) return fail('Missing photo.');

  const operation = String(formData.get('operation') ?? '');
  if (operation !== 'hide' && operation !== 'restore') return fail('Unknown operation.');

  const db = getDb();
  const [photo] = await db
    .select({
      uploadedBy: albumPhotos.uploadedBy,
      hiddenAt: albumPhotos.hiddenAt,
      hiddenBy: albumPhotos.hiddenBy,
    })
    .from(albumPhotos)
    .where(eq(albumPhotos.id, photoId))
    .limit(1);

  if (!photo) return fail('That photo no longer exists.');

  const verdict = authorizeAlbumChange({
    actor: identity ? { personId: identity.personId, role: identity.role } : null,
    photo,
    operation,
  });
  if (!identity || !verdict.allowed) return fail(verdict.allowed ? 'Sign in first.' : verdict.reason);

  // The state it was authorised against is part of the condition, so two taps
  // racing cannot leave it hidden "by" whoever came second.
  const changed = await db
    .update(albumPhotos)
    .set(
      operation === 'hide'
        ? { hiddenAt: new Date(), hiddenBy: identity.personId }
        : { hiddenAt: null, hiddenBy: null },
    )
    .where(
      and(
        eq(albumPhotos.id, photoId),
        operation === 'hide' ? isNull(albumPhotos.hiddenAt) : isNotNull(albumPhotos.hiddenAt),
      ),
    )
    .returning({ id: albumPhotos.id });

  /*
   * Nothing changed: somebody else got there between the read above and this
   * write. Saying "taken down" anyway was wrong in the one case it matters —
   * the admin and the uploader tapping together, the uploader's landing first.
   * The admin was told it was done and it was logged as theirs, but the photo
   * was down "by" the uploader, who could put it straight back.
   */
  if (changed.length === 0) {
    revalidatePath('/album');
    return fail('Somebody else changed that photo a moment ago. Have another look.');
  }

  await recordAudit(
    {
      actor: identity,
      action: operation === 'hide' ? 'album.hide' : 'album.restore',
      targetType: 'album_photo',
      targetId: photoId,
      before: { uploadedBy: photo.uploadedBy, hiddenBy: photo.hiddenBy },
    },
    db,
  );

  revalidatePath('/album');
  return {
    error: null,
    notice:
      operation === 'hide'
        ? 'Taken down. It is under "Taken down" below if you want it back.'
        : 'Back in the album.',
  };
}
