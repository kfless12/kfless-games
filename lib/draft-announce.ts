/*
 * "The pick is in" — SPEC.md §17.7. When a poll brings a new pick, the draft
 * board announces it. This is the rule for when, kept apart from the component
 * that draws it so it can be tested without a browser.
 *
 * `seen` is the latest pick this board has already shown: the one that was
 * there when it opened, then whatever it has announced since. So a board never
 * announces what was already on it when someone arrived.
 */

/** A pick as the rule sees it: which number, and who. Pick 0 is "none yet". */
export type PickMark = { pickNumber: number; playerId: string | null };

export const NO_PICK: PickMark = { pickNumber: 0, playerId: null };

export function pickAnnouncement(
  seen: PickMark,
  latest: PickMark,
): { announce: boolean; seen: PickMark } {
  // A new pick, or several since the last poll: announce the latest one only.
  if (latest.pickNumber > seen.pickNumber) return { announce: true, seen: latest };

  /*
   * Fewer picks than before: the admin undid one (§5.4). Nothing to celebrate,
   * but the mark has to come down with it.
   */
  if (latest.pickNumber < seen.pickNumber) return { announce: false, seen: latest };

  /*
   * The same number with somebody else in it: an undo and a re-pick that both
   * landed between two polls — the admin putting a mis-tap right inside five
   * seconds. Comparing numbers alone, that pick passed unannounced and the
   * undone player's announcement stayed on screen.
   */
  if (latest.pickNumber > 0 && latest.playerId !== seen.playerId) {
    return { announce: true, seen: latest };
  }

  return { announce: false, seen };
}
