import { timeAgo } from '@/lib/feed';

/*
 * The announcement as everyone sees it — SPEC.md §17.4. Rendered as text:
 * React escapes it, and the line breaks come from CSS rather than markup.
 */
export function AnnouncementBanner({
  text,
  postedAt,
  now,
  size = 'phone',
}: {
  text: string | null | undefined;
  postedAt: Date | null | undefined;
  now: Date;
  size?: 'phone' | 'screen';
}) {
  if (!text) return null;

  const when = timeAgo(postedAt ?? null, now);

  return (
    /*
      A labelled region, not role="status". A live region is read out again
      every time its text changes, and "3 min ago" changes every minute.
    */
    <section aria-label="Announcement" className="card-hot">
      <p className="eyebrow">
        Announcement{when && <> &middot; {when}</>}
      </p>
      {/* overflow-wrap: a pasted link is one long word and would widen every dashboard. */}
      <p
        className={`mt-1 whitespace-pre-line font-black leading-tight [overflow-wrap:anywhere] ${
          size === 'screen' ? 'text-3xl' : 'text-lg'
        }`}
      >
        {text}
      </p>
    </section>
  );
}
