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
    <section role="status" className="card-hot">
      <p className="eyebrow">
        Announcement{when && <> &middot; {when}</>}
      </p>
      <p
        className={`mt-1 whitespace-pre-line font-black leading-tight ${
          size === 'screen' ? 'text-3xl' : 'text-lg'
        }`}
      >
        {text}
      </p>
    </section>
  );
}
