/*
 * "The pick is in" — SPEC.md §17.7. When a poll brings a new pick, the draft
 * board announces it. This is the rule for when, kept apart from the component
 * that draws it so it can be tested without a browser.
 *
 * `seen` is the highest pick number this board has already shown: the number
 * that was there when it opened, then whatever it has announced since. So a
 * board never announces what was already on it when someone arrived.
 */
export function pickAnnouncement(
  seen: number,
  latest: number,
): { announce: boolean; seen: number } {
  // A new pick, or several since the last poll: announce the latest one only.
  if (latest > seen) return { announce: true, seen: latest };

  /*
   * Fewer picks than before: the admin undid one (§5.4). Nothing to celebrate,
   * but the mark has to come down with it — otherwise the pick that replaces
   * the undone one carries the same number and would pass unannounced.
   */
  if (latest < seen) return { announce: false, seen: latest };

  return { announce: false, seen };
}
