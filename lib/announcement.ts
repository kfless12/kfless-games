/*
 * The announcement — SPEC.md §17.4. One short message from whoever is running
 * the games, shown on every dashboard, the queue and the big screen.
 *
 * Plain text. It is rendered as text and never as markup, so what the admin
 * types is exactly what seventeen phones show.
 */

/** Long enough for "Lunch at 1, beer pong finals at 3", short enough to read at a glance. */
export const ANNOUNCEMENT_MAX = 280;

/** More lines than this is a notice board, not a banner. */
export const ANNOUNCEMENT_MAX_LINES = 4;

export type ParsedAnnouncement = { ok: true; text: string } | { ok: false; error: string };

export function parseAnnouncement(raw: unknown): ParsedAnnouncement {
  const text = String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    // Trailing spaces on a line, then blank lines: one line break is the most
    // a banner has room for.
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();

  if (text === '') return { ok: false, error: 'Write something first.' };

  if (text.length > ANNOUNCEMENT_MAX) {
    return {
      ok: false,
      error: `That is ${text.length} characters. Keep it to ${ANNOUNCEMENT_MAX} — it has to fit on a phone.`,
    };
  }

  if (text.split('\n').length > ANNOUNCEMENT_MAX_LINES) {
    return { ok: false, error: `Keep it to ${ANNOUNCEMENT_MAX_LINES} lines.` };
  }

  return { ok: true, text };
}
