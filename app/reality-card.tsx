import {
  gamesPlayed,
  scoutingVerdict,
  VERDICT_LABELS,
  VERDICT_LINES,
  VERDICT_MIN_GAMES,
  winPercent,
  type PlayerRecord,
} from '@/lib/records';

/*
 * "Scouting report vs reality": the record a player has actually put together,
 * next to the number they gave themselves. The gap is the joke.
 *
 * Decorative in both directions — it reads results and ratings and feeds
 * nothing (CLAUDE.md invariant 7). Nothing is drawn before a first decided
 * match, so a card is not captioned "0-0" for the whole of draft week.
 */
export function RealityCard({
  record,
  overall,
}: {
  record: PlayerRecord | undefined;
  /** lib/profile.ts overallRating(): the mean of the ratings on the card. */
  overall: number | null;
}) {
  if (!record || gamesPlayed(record) === 0) return null;

  const percent = winPercent(record);
  const verdict = scoutingVerdict(overall, record);

  return (
    <section className="flex flex-col gap-2">
      <h2 className="section-title">Scouting report vs reality</h2>

      <div className="card-quiet flex flex-col gap-2">
        <p className="flex items-baseline justify-between gap-3">
          <span className="text-sm font-bold uppercase tracking-wide text-muted">Record</span>
          <span className="text-3xl font-black tabular-nums">
            {record.wins}&ndash;{record.losses}
          </span>
        </p>

        <p className="text-base">
          Won {percent}% of {gamesPlayed(record)} match{gamesPlayed(record) === 1 ? '' : 'es'}
          {overall !== null && <> &middot; rated {overall} on the card</>}.
        </p>

        {verdict.kind === 'UNRATED' && (
          <p className="text-base text-muted">No ratings on the card to hold that against.</p>
        )}

        {verdict.kind === 'TOO_EARLY' && (
          <p className="text-base text-muted">
            Too early to call &mdash; the verdict comes after {VERDICT_MIN_GAMES} matches.
          </p>
        )}

        {(verdict.kind === 'OVERSOLD' ||
          verdict.kind === 'SANDBAGGER' ||
          verdict.kind === 'AS_ADVERTISED') && (
          <p className="flex flex-wrap items-center gap-2 text-base font-bold">
            <span className={`chip ${verdict.kind === 'AS_ADVERTISED' ? '' : 'chip-amber'}`}>
              {VERDICT_LABELS[verdict.kind]}
            </span>
            {VERDICT_LINES[verdict.kind]}
          </p>
        )}
      </div>

      <p className="text-sm text-muted">
        For fun only. Counts the matches this player was named in, and every whole-team game.
      </p>
    </section>
  );
}
