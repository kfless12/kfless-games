import Link from 'next/link';

import { feedHeadline, timeAgo, type FeedItem } from '@/lib/feed';
import { matchHref } from '@/lib/game-view';

/*
 * The newest results as a list — SPEC.md §17.2. Each row goes to the match it
 * reports; a heat has no card of its own, so it goes to its game.
 *
 * `now` is passed in rather than read here so the page decides the moment once
 * and every row agrees with it.
 */
export function ResultsFeed({ items, now }: { items: FeedItem[]; now: Date }) {
  return (
    <ul className="card flex flex-col">
      {items.map((item) => {
        const when = timeAgo(item.completedAt, now);

        return (
          <li key={item.matchId} className="border-b border-rule last:border-b-0">
            <Link
              href={
                item.kind === 'HEAT'
                  ? `/games/${item.gameId}`
                  : matchHref(item.gameId, item.matchId)
              }
              className="flex min-h-11 items-center gap-3 py-2"
            >
              <span
                aria-hidden
                className="swatch"
                style={{ backgroundColor: item.winnerColor }}
              />
              <span className="min-w-0 flex-1">
                <span className="block font-bold leading-tight underline [overflow-wrap:anywhere]">
                  {feedHeadline(item)}
                </span>
                <span className="block text-xs font-bold uppercase leading-snug tracking-wide text-muted">
                  {item.gameName}
                  {when && <> &middot; {when}</>}
                </span>
              </span>
              {item.score && (
                <span className="shrink-0 text-lg font-black tabular-nums">{item.score}</span>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
