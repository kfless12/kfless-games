import Link from 'next/link';

import { EmptyState, PageHeader, SectionHeading } from '@/app/ui';
import { ALBUM_PAGE_SIZE, albumPage, authorizeAlbumChange } from '@/lib/album';
import { type AlbumPhoto, loadAlbumPage } from '@/lib/album-db';
import { isAdmin, requireIdentity } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { firstNameOf } from '@/lib/entries';
import { timeAgo } from '@/lib/feed';

import { PhotoAction } from './photo-action';
import { UploadForm } from './upload-form';

export const dynamic = 'force-dynamic';

/**
 * The shared album — SPEC.md §17.8. Everyone's photos of the weekend in one
 * place, newest first.
 *
 * Credential required like every page (§3.4), and so are the photos: each is
 * served by /api/images/<id>, which checks the cookie and, for a photo that
 * has been taken down, who is asking.
 *
 * Not polled. It is a page people visit, and re-rendering two dozen photos
 * every ten seconds for whoever left it open would spend the request
 * allowance (§16.3 rule 5) on nothing.
 */
export default async function AlbumPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const identity = await requireIdentity();
  const admin = isAdmin(identity);
  const page = albumPage((await searchParams).page);

  const album = await loadAlbumPage({ personId: identity.personId, admin }, page, getDb());
  const now = new Date();
  const actor = { personId: identity.personId, role: identity.role };

  const may = (photo: AlbumPhoto, operation: 'hide' | 'restore') =>
    authorizeAlbumChange({ actor, photo, operation }).allowed;

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-6 px-4 py-6">
      <PageHeader
        eyebrow="The weekend in photos"
        title="Album"
        action={
          <Link href="/" className="btn btn-quiet">
            Home
          </Link>
        }
      />

      {page === 1 && <UploadForm used={album.mine} />}

      <section className="flex flex-col gap-3">
        <SectionHeading
          title={page === 1 ? 'Photos' : `Photos, page ${page}`}
          aside={
            <span className="text-sm text-muted">
              {album.visibleCount === 0
                ? 'none yet'
                : `${album.visibleCount} photo${album.visibleCount === 1 ? '' : 's'}`}
            </span>
          }
        />

        {album.photos.length === 0 ? (
          <EmptyState>
            {page === 1
              ? 'Nobody has added a photo yet. Be the first.'
              : 'There is nothing this far back.'}
          </EmptyState>
        ) : (
          <ul className="grid grid-cols-2 gap-3">
            {album.photos.map((photo) => (
              <li key={photo.id} className="flex min-w-0 flex-col gap-1">
                <Tile photo={photo} now={now} />
                {may(photo, 'hide') && <PhotoAction photoId={photo.id} operation="hide" />}
              </li>
            ))}
          </ul>
        )}

        {(page > 1 || album.hasMore) && (
          <nav aria-label="Album pages" className="flex gap-2">
            {page > 1 && (
              <Link href={page === 2 ? '/album' : `/album?page=${page - 1}`} className="btn flex-1">
                Newer
              </Link>
            )}
            {album.hasMore && (
              <Link href={`/album?page=${page + 1}`} className="btn flex-1">
                Older
              </Link>
            )}
          </nav>
        )}
      </section>

      {album.hidden.length > 0 && (
        <details className="card-quiet disclosure">
          <summary>
            Taken down ({album.hidden.length})
          </summary>
          <p className="mt-2 text-sm text-muted">
            {admin
              ? 'Only you and whoever added each one can see these. Nothing is deleted.'
              : 'Only you and the admin can see these. They still count toward your limit.'}
          </p>
          <ul className="mt-3 grid grid-cols-2 gap-3">
            {album.hidden.map((photo) => (
              <li key={photo.id} className="flex min-w-0 flex-col gap-1">
                <Tile photo={photo} now={now} />
                {may(photo, 'restore') ? (
                  <PhotoAction photoId={photo.id} operation="restore" />
                ) : (
                  <p className="text-sm text-muted">Taken down by the admin.</p>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}

      <p className="text-sm text-muted">
        Up to {ALBUM_PAGE_SIZE} to a page. Only people signed in to the games can see these.
      </p>
    </main>
  );
}

function Tile({ photo, now }: { photo: AlbumPhoto; now: Date }) {
  const who = firstNameOf(photo.uploaderName);
  const when = timeAgo(photo.createdAt, now);

  return (
    <>
      {/* The full photo, in its own tab: the browser's own viewer pinches and zooms. */}
      <a href={photo.imageUrl} target="_blank" rel="noopener noreferrer" className="block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={photo.imageUrl}
          alt={photo.caption ?? `Photo added by ${who}`}
          width={photo.width}
          height={photo.height}
          loading="lazy"
          decoding="async"
          className="aspect-square w-full rounded-lg border-2 border-ink bg-foam object-cover"
        />
      </a>
      {/*
        A caption can be 120 characters with no space in it. Without this it
        does not wrap: it widens its column, and the whole album scrolls
        sideways for everyone.
      */}
      {photo.caption && (
        <p className="text-sm font-bold leading-snug [overflow-wrap:anywhere]">{photo.caption}</p>
      )}
      <p className="text-xs font-bold uppercase tracking-wide text-muted">
        {who}
        {when && <> &middot; {when}</>}
      </p>
    </>
  );
}
