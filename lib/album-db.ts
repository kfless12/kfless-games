import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';

import { ALBUM_PAGE_SIZE, authorizeAlbumUpload } from '@/lib/album';
import { type Db, getDb } from '@/lib/db';
import { albumPhotos, images, players } from '@/lib/db/schema';
import type { ImageInfo } from '@/lib/images';
import { imageUrlFor } from '@/lib/upload';

export type AlbumPhoto = {
  id: string;
  imageUrl: string;
  width: number;
  height: number;
  caption: string | null;
  createdAt: Date;
  hiddenAt: Date | null;
  hiddenBy: string | null;
  uploadedBy: string;
  uploaderName: string;
};

function photoColumns() {
  return {
    id: albumPhotos.id,
    imageId: albumPhotos.imageId,
    width: images.width,
    height: images.height,
    caption: albumPhotos.caption,
    createdAt: albumPhotos.createdAt,
    hiddenAt: albumPhotos.hiddenAt,
    hiddenBy: albumPhotos.hiddenBy,
    uploadedBy: albumPhotos.uploadedBy,
    uploaderName: players.fullName,
  };
}

type PhotoRow = {
  id: string;
  imageId: string;
  width: number;
  height: number;
  caption: string | null;
  createdAt: Date;
  hiddenAt: Date | null;
  hiddenBy: string | null;
  uploadedBy: string;
  uploaderName: string;
};

function toPhoto(row: PhotoRow): AlbumPhoto {
  return {
    id: row.id,
    imageUrl: imageUrlFor(row.imageId),
    width: row.width,
    height: row.height,
    caption: row.caption,
    createdAt: row.createdAt,
    hiddenAt: row.hiddenAt,
    hiddenBy: row.hiddenBy,
    uploadedBy: row.uploadedBy,
    uploaderName: row.uploaderName,
  };
}

/**
 * One page of the album for one viewer, with everything the page shows around
 * it. Never the image bytes — those stay in `images` and are fetched one photo
 * at a time by the browser (SPEC.md §4.9).
 */
export async function loadAlbumPage(
  viewer: { personId: string; admin: boolean },
  page: number,
  db: Db = getDb(),
) {
  const [visibleRows, totals, hiddenRows] = await Promise.all([
    db
      .select(photoColumns())
      .from(albumPhotos)
      .innerJoin(images, eq(images.id, albumPhotos.imageId))
      .innerJoin(players, eq(players.id, albumPhotos.uploadedBy))
      .where(isNull(albumPhotos.hiddenAt))
      .orderBy(desc(albumPhotos.createdAt), desc(albumPhotos.id))
      // One more than a page, to know whether there is another.
      .limit(ALBUM_PAGE_SIZE + 1)
      .offset((page - 1) * ALBUM_PAGE_SIZE),

    db
      .select({
        visible: sql<number>`count(*) filter (where ${albumPhotos.hiddenAt} is null)::int`,
        // Hidden ones included: they count against the limit (lib/album.ts).
        mine: sql<number>`count(*) filter (where ${albumPhotos.uploadedBy} = ${viewer.personId})::int`,
      })
      .from(albumPhotos),

    // What has been taken down, for the people who can put it back or see why.
    db
      .select(photoColumns())
      .from(albumPhotos)
      .innerJoin(images, eq(images.id, albumPhotos.imageId))
      .innerJoin(players, eq(players.id, albumPhotos.uploadedBy))
      .where(
        and(
          isNotNull(albumPhotos.hiddenAt),
          viewer.admin ? undefined : eq(albumPhotos.uploadedBy, viewer.personId),
        ),
      )
      .orderBy(desc(albumPhotos.hiddenAt))
      .limit(60),
  ]);

  return {
    photos: visibleRows.slice(0, ALBUM_PAGE_SIZE).map(toPhoto),
    hasMore: visibleRows.length > ALBUM_PAGE_SIZE,
    visibleCount: totals[0]?.visible ?? 0,
    mine: totals[0]?.mine ?? 0,
    hidden: hiddenRows.map(toPhoto),
  };
}

export type AddedPhoto = { ok: true; id: string } | { ok: false; error: string };

/**
 * Stores a photo the caller has already validated.
 *
 * One transaction, for two reasons. The image row and the album row are useless
 * without each other. And the limit has to hold when a phone sends two photos
 * at once: the person's own row is locked first, so their uploads queue behind
 * each other and the count each one reads is the true one. A row lock outside
 * a transaction is released at once through a pooling endpoint (SPEC.md §16.3).
 *
 * Refusals return before anything is written — returning from the callback
 * commits, so there must be nothing to commit.
 */
export async function addAlbumPhotoRow(
  input: {
    uploadedBy: string;
    bytes: Uint8Array;
    info: ImageInfo;
    caption: string | null;
  },
  db: Db = getDb(),
): Promise<AddedPhoto> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select id from players where id = ${input.uploadedBy} for update`);

    const [{ existing }] = await tx
      .select({ existing: sql<number>`count(*)::int` })
      .from(albumPhotos)
      .where(eq(albumPhotos.uploadedBy, input.uploadedBy));

    const verdict = authorizeAlbumUpload({ signedIn: true, existing });
    if (!verdict.allowed) return { ok: false as const, error: verdict.reason };

    const [image] = await tx
      .insert(images)
      .values({
        mimeType: input.info.mimeType,
        bytes: Buffer.from(input.bytes),
        byteSize: input.bytes.length,
        width: input.info.width,
        height: input.info.height,
        uploadedBy: input.uploadedBy,
      })
      .returning({ id: images.id });

    const [photo] = await tx
      .insert(albumPhotos)
      .values({ imageId: image.id, uploadedBy: input.uploadedBy, caption: input.caption })
      .returning({ id: albumPhotos.id });

    return { ok: true as const, id: photo.id };
  });
}
