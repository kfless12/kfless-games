/*
 * Snake draft order. SPEC.md §1.1 and §5.2.
 *
 * Pure and database-free so it can be tested directly. The counts are
 * parameters rather than constants because SPEC.md §1 says team and player
 * counts are read from the database — correctness at 4 teams and 13 picks is
 * what matters, but nothing here hardcodes it.
 *
 * At 4 teams and 13 picks:
 *
 *   Round 1  picks  1- 4   order 1 -> 4
 *   Round 2  picks  5- 8   order 4 -> 1
 *   Round 3  picks  9-12   order 1 -> 4
 *   Round 4  pick  13      order 4 -> 1   (only one pick occurs)
 *
 * So pick 13 belongs to the captain who picked 4th in round one, and that team
 * ends with 5 players. SPEC.md §1.1 is explicit that this is intentional and
 * must not be "fixed".
 */

export type DraftSlot = {
  /** 1-indexed overall pick number. */
  pickNumber: number;
  /** 1-indexed round. */
  round: number;
  /** 1-indexed position within the round, in pick order. */
  indexInRound: number;
  /** The team's `draft_position`, 1..teamCount. */
  draftPosition: number;
};

/**
 * Which draft position owns a given pick number.
 *
 * Odd rounds run forwards (1 -> teamCount), even rounds backwards.
 */
export function slotForPick(pickNumber: number, teamCount: number): DraftSlot {
  if (!Number.isInteger(pickNumber) || pickNumber < 1) {
    throw new Error(`slotForPick: pickNumber must be a positive integer, got ${pickNumber}`);
  }
  if (!Number.isInteger(teamCount) || teamCount < 1) {
    throw new Error(`slotForPick: teamCount must be a positive integer, got ${teamCount}`);
  }

  const zeroBased = pickNumber - 1;
  const round = Math.floor(zeroBased / teamCount) + 1;
  const indexInRound = (zeroBased % teamCount) + 1;
  const forwards = round % 2 === 1;
  const draftPosition = forwards ? indexInRound : teamCount - indexInRound + 1;

  return { pickNumber, round, indexInRound, draftPosition };
}

/** Every slot in the draft, in order. */
export function draftOrder(totalPicks: number, teamCount: number): DraftSlot[] {
  if (!Number.isInteger(totalPicks) || totalPicks < 0) {
    throw new Error(`draftOrder: totalPicks must be a non-negative integer, got ${totalPicks}`);
  }
  return Array.from({ length: totalPicks }, (_, i) => slotForPick(i + 1, teamCount));
}

/** How many picks each draft position gets. Index 0 is position 1. */
export function picksPerPosition(totalPicks: number, teamCount: number): number[] {
  const counts = new Array<number>(teamCount).fill(0);
  for (const slot of draftOrder(totalPicks, teamCount)) {
    counts[slot.draftPosition - 1] += 1;
  }
  return counts;
}

/**
 * The slot that is on the clock given how many picks have already been made,
 * or null when the draft is finished.
 */
export function currentSlot(
  picksMade: number,
  totalPicks: number,
  teamCount: number,
): DraftSlot | null {
  if (picksMade >= totalPicks) return null;
  return slotForPick(picksMade + 1, teamCount);
}

/** The next few slots after the one on the clock. SPEC.md §5.3 shows three. */
export function upcomingSlots(
  picksMade: number,
  totalPicks: number,
  teamCount: number,
  count = 3,
): DraftSlot[] {
  const slots: DraftSlot[] = [];
  for (let pick = picksMade + 2; pick <= totalPicks && slots.length < count; pick += 1) {
    slots.push(slotForPick(pick, teamCount));
  }
  return slots;
}

/**
 * How many picks the draft has in total: enough to fill every roster from the
 * pool of undrafted players. Derived rather than hardcoded to 13.
 */
export function totalPicksFor(playerCount: number, captainCount: number): number {
  return playerCount - captainCount;
}

// ---------------------------------------------------------------------------
// The pick order — SPEC.md §5.1
//
// "Admin manually enters the pick order (1–4) for the four captains. Do not
// build a randomizer." So: the admin arranges the teams by hand, and these two
// functions decide whether that arrangement can be saved. Nothing here chooses
// an order.
// ---------------------------------------------------------------------------

export type DraftOrderVerdict = { allowed: true } | { allowed: false; reason: string };

/**
 * Whether the pick order may be changed right now.
 *
 * Only before the draft starts and with no picks on the board. Snake order is
 * computed from draft_position on every read, so changing it mid-draft would
 * re-deal every pick already made to a different team's turn.
 */
export function authorizeDraftOrderChange(input: {
  isAdmin: boolean;
  status: 'NOT_STARTED' | 'LIVE' | 'COMPLETE';
  picksMade: number;
}): DraftOrderVerdict {
  if (!input.isAdmin) return { allowed: false, reason: 'Admin only.' };

  if (input.picksMade > 0) {
    return {
      allowed: false,
      reason: 'There are picks on the board. Undo them before changing the pick order.',
    };
  }
  if (input.status !== 'NOT_STARTED') {
    return {
      allowed: false,
      reason: 'The pick order is fixed once the draft has started. Put it back to not started first.',
    };
  }

  return { allowed: true };
}

/**
 * Whether a submitted order is one: every team, exactly once.
 *
 * `submitted` is team ids from first pick to last. A short list, a repeat or an
 * unknown id would each leave two teams on one position or one team on none.
 */
export function validateDraftOrder(teamIds: string[], submitted: string[]): DraftOrderVerdict {
  if (new Set(submitted).size !== submitted.length) {
    return { allowed: false, reason: 'That order lists the same team twice.' };
  }

  const known = new Set(teamIds);
  if (submitted.some((teamId) => !known.has(teamId))) {
    return { allowed: false, reason: 'That order names a team that does not exist.' };
  }

  if (submitted.length !== teamIds.length) {
    return {
      allowed: false,
      reason: `The order has to place all ${teamIds.length} teams.`,
    };
  }

  return { allowed: true };
}

// ---------------------------------------------------------------------------
// Pick authorization
//
// SPEC.md §5.2: "reject any pick where the submitting person is not the current
// picker, or where the player is already drafted. Do not rely on the UI to
// prevent this."
//
// The decision is pure and lives here so it can be tested directly. The action
// in app/draft/actions.ts supplies the facts from a locked transaction and
// applies the verdict; whether the player is still available is decided by the
// database itself, as a conditional UPDATE.
// ---------------------------------------------------------------------------

export type PickRequest = {
  status: 'NOT_STARTED' | 'LIVE' | 'COMPLETE';
  paused: boolean;
  /** The person submitting the pick. Null means nobody is signed in. */
  submitterId: string | null;
  submitterIsAdmin: boolean;
  /** Captain of the team currently on the clock, or null if nobody is. */
  onTheClockCaptainId: string | null;
  onTheClockTeamName: string | null;
  /**
   * The pick number the submitter's board was showing when they tapped, and the
   * one actually on the clock. A submission only names a player — the server
   * decides which team gets them — so a tap on a board that has moved on would
   * draft that player for somebody the submitter never meant. Left out (or
   * null), nothing is compared.
   */
  expectedPickNumber?: number | null;
  currentPickNumber?: number | null;
};

export type PickVerdict =
  | { allowed: true; onBehalf: boolean }
  | { allowed: false; reason: string };

export function authorizePick(request: PickRequest): PickVerdict {
  if (!request.submitterId) {
    return { allowed: false, reason: 'Sign in first.' };
  }
  if (request.status !== 'LIVE') {
    return { allowed: false, reason: 'The draft is not live.' };
  }
  if (request.paused) {
    return { allowed: false, reason: 'The draft is paused.' };
  }
  if (!request.onTheClockCaptainId) {
    return { allowed: false, reason: 'Nobody is on the clock.' };
  }

  const isTheirTurn = request.submitterId === request.onTheClockCaptainId;

  // SPEC.md §5.4: the admin may pick on behalf of any captain.
  if (!isTheirTurn && !request.submitterIsAdmin) {
    const who = request.onTheClockTeamName ?? 'another team';
    return { allowed: false, reason: `It is ${who}'s pick.` };
  }

  // They may pick — but only the pick they were looking at. Asked last, so
  // someone who could not pick anyway gets the plain "it is X's pick".
  const expected = request.expectedPickNumber;
  const current = request.currentPickNumber;
  if (expected != null && current != null && expected !== current) {
    const who = request.onTheClockTeamName ?? 'the next team';
    return {
      allowed: false,
      reason: `The board moved on — it is now pick ${current}, for ${who}. Check it and pick again.`,
    };
  }

  return { allowed: true, onBehalf: !isTheirTurn };
}
