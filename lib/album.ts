/*
 * The shared photo album — SPEC.md §17.8. The rules, with no database and no
 * request in them, so they can be tested directly: how many photos a person
 * may add, how big one may be, what a caption may be, and who may take a photo
 * down or put it back.
 *
 * The server applies every one of these again whatever the browser did
 * (CLAUDE.md invariant 6).
 */

/** Photos per person, hidden ones included — see authorizeAlbumUpload. */
export const ALBUM_MAX_PER_PERSON = 12;

/*
 * Tighter than a player photo's 5 MB and 2000px (lib/images.ts). There are
 * seventeen profile photos and there can be two hundred of these, each one a
 * row in Postgres, a slice of every backup, and bytes the Worker has to copy
 * out of the database on its CPU budget (SPEC.md §16.3 rule 5). The browser
 * resizes to 1280px and well under this before sending; a client that does
 * not is refused rather than believed.
 */
export const ALBUM_MAX_BYTES = 600 * 1024;
export const ALBUM_MAX_DIMENSION = 1600;

export const ALBUM_CAPTION_MAX = 120;

/** Photos per page of the album. */
export const ALBUM_PAGE_SIZE = 24;

export type AlbumVerdict = { allowed: true } | { allowed: false; reason: string };

/**
 * May this person add another photo?
 *
 * Hidden photos count. If they did not, taking one down would hand the slot
 * back, and anyone could fill the database twelve at a time. Twelve is plenty
 * for a weekend, and it is why "remove" is "hide" and can be undone.
 */
export function authorizeAlbumUpload(input: {
  signedIn: boolean;
  /** Photos this person has already added, visible or hidden. */
  existing: number;
}): AlbumVerdict {
  if (!input.signedIn) return { allowed: false, reason: 'Sign in first.' };

  if (input.existing >= ALBUM_MAX_PER_PERSON) {
    return {
      allowed: false,
      reason: `You have added ${ALBUM_MAX_PER_PERSON} photos, which is the limit for one person.`,
    };
  }

  return { allowed: true };
}

/** The album's own limits on an image the general gate has already accepted. */
export function albumImageProblem(image: {
  byteSize: number;
  width: number;
  height: number;
}): string | null {
  if (image.byteSize > ALBUM_MAX_BYTES) {
    return `That photo is ${Math.ceil(image.byteSize / 1024)} KB. The album takes up to ${ALBUM_MAX_BYTES / 1024} KB — try it again, and let the page shrink it first.`;
  }
  if (image.width > ALBUM_MAX_DIMENSION || image.height > ALBUM_MAX_DIMENSION) {
    return `That photo is wider or taller than ${ALBUM_MAX_DIMENSION}px.`;
  }
  return null;
}

export type ParsedCaption = { ok: true; caption: string | null } | { ok: false; error: string };

/** One line, optional. Line breaks become spaces: a caption sits under a thumbnail. */
export function parseCaption(raw: unknown): ParsedCaption {
  const caption = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();

  if (caption === '') return { ok: true, caption: null };

  if (caption.length > ALBUM_CAPTION_MAX) {
    return {
      ok: false,
      error: `That caption is ${caption.length} characters. Keep it to ${ALBUM_CAPTION_MAX}.`,
    };
  }

  return { ok: true, caption };
}

export type AlbumActor = { personId: string; role: string } | null;

export type AlbumPhotoFacts = {
  uploadedBy: string;
  /** Null while the photo is on show. */
  hiddenAt: Date | null;
  hiddenBy: string | null;
};

/**
 * Who may take a photo down, and who may put it back.
 *
 * - Down: the person who added it, or the admin.
 * - Back: the admin, always. The person who added it, only if they were the
 *   one who took it down — a photo the admin removed stays removed until the
 *   admin says otherwise, or taking one down would mean nothing.
 */
export function authorizeAlbumChange(input: {
  actor: AlbumActor;
  photo: AlbumPhotoFacts;
  operation: 'hide' | 'restore';
}): AlbumVerdict {
  const { actor, photo, operation } = input;
  if (!actor) return { allowed: false, reason: 'Sign in first.' };

  const admin = actor.role === 'ADMIN';
  const mine = photo.uploadedBy === actor.personId;
  const hidden = photo.hiddenAt !== null;

  if (operation === 'hide') {
    if (hidden) return { allowed: false, reason: 'That photo is already down.' };
    if (admin || mine) return { allowed: true };
    return { allowed: false, reason: 'Only whoever added a photo, or the admin, can take it down.' };
  }

  if (!hidden) return { allowed: false, reason: 'That photo is already up.' };
  if (admin) return { allowed: true };
  if (mine && photo.hiddenBy === actor.personId) return { allowed: true };
  if (mine) {
    return { allowed: false, reason: 'The admin took that one down, so only the admin can put it back.' };
  }
  return { allowed: false, reason: 'Only whoever added a photo, or the admin, can put it back.' };
}

/**
 * May this viewer be served a photo's bytes? A photo that has been taken down
 * is still stored, and its address is in the page source of anyone who saw it,
 * so the image route asks this too.
 */
export function canSeeAlbumPhoto(actor: AlbumActor, photo: AlbumPhotoFacts): boolean {
  if (!actor) return false;
  if (photo.hiddenAt === null) return true;
  return actor.role === 'ADMIN' || photo.uploadedBy === actor.personId;
}

/** The 1-based page number out of a query string. Anything odd is page 1. */
export function albumPage(raw: string | undefined): number {
  const page = Number(raw);
  return Number.isInteger(page) && page >= 1 && page <= 1000 ? page : 1;
}
