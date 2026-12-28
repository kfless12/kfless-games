'use server';

import { and, asc, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';

import { recordAudit } from '@/lib/audit';
import { identify, isAdmin } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { eventState, players, teams } from '@/lib/db/schema';
import {
  authorizeDraftOrderChange,
  authorizePick,
  currentSlot,
  totalPicksFor,
  validateDraftOrder,
} from '@/lib/draft';
import { isUuid } from '@/lib/uuid';

import type { DraftActionState } from './state';

/*
 * Draft mutations. SPEC.md §5.2 makes server-side enforcement mandatory:
 * "reject any pick where the submitting person is not the current picker, or
 * where the player is already drafted. Do not rely on the UI to prevent this."
 *
 * Every mutation runs inside a transaction that first takes a row lock on
 * event_state. That serialises the whole draft: two captains tapping DRAFT at
 * the same instant cannot both read the same pick number and both write.
 */

type Tx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

/** Locks the draft so only one mutation can be in flight at a time. */
async function lockDraft(tx: Tx) {
  await tx.execute(sql`select 1 from ${eventState} where ${eventState.id} = 1 for update`);

  const [state] = await tx.select().from(eventState).where(eq(eventState.id, 1)).limit(1);
  return state;
}

async function rosterShape(tx: Tx) {
  const [counts] = await tx
    .select({
      playerCount: sql<number>`count(*)::int`,
      captainCount: sql<number>`count(*) filter (where ${players.isCaptain})::int`,
      picksMade: sql<number>`count(*) filter (where ${players.draftPickNumber} is not null)::int`,
    })
    .from(players);

  const [teamCount] = await tx.select({ count: sql<number>`count(*)::int` }).from(teams);

  return {
    totalPicks: totalPicksFor(counts.playerCount, counts.captainCount),
    picksMade: counts.picksMade,
    teamCount: teamCount.count,
  };
}

// ---------------------------------------------------------------------------
// Making a pick
// ---------------------------------------------------------------------------

export async function makePick(
  _previous: DraftActionState,
  formData: FormData,
): Promise<DraftActionState> {
  const identity = await identify();
  if (!identity) return fail('Sign in first.');

  const playerId = String(formData.get('playerId') ?? '');
  if (!isUuid(playerId)) return fail('Pick a player.');

  // Which pick the board was showing when the button was tapped. Compared with
  // the pick actually on the clock inside the locked transaction below.
  const expectedRaw = String(formData.get('expectedPick') ?? '');
  const expectedPickNumber = /^\d+$/.test(expectedRaw) ? Number(expectedRaw) : null;

  const db = getDb();

  const outcome = await db.transaction(async (tx) => {
    const state = await lockDraft(tx);

    const shape = await rosterShape(tx);
    const slot = state?.draftStatus === 'LIVE'
      ? currentSlot(shape.picksMade, shape.totalPicks, shape.teamCount)
      : null;

    const [onTheClock] = slot
      ? await tx
          .select({ id: teams.id, name: teams.name, captainId: teams.captainId })
          .from(teams)
          .where(eq(teams.draftPosition, slot.draftPosition))
          .limit(1)
      : [];

    // THE check, decided by lib/draft.ts so it is unit tested rather than only
    // reachable through a request.
    const verdict = authorizePick({
      status: (state?.draftStatus ?? 'NOT_STARTED') as 'NOT_STARTED' | 'LIVE' | 'COMPLETE',
      paused: state?.draftPaused ?? false,
      submitterId: identity.personId,
      submitterIsAdmin: isAdmin(identity),
      onTheClockCaptainId: onTheClock?.captainId ?? null,
      onTheClockTeamName: onTheClock?.name ?? null,
      expectedPickNumber,
      currentPickNumber: slot?.pickNumber ?? null,
    });

    if (!verdict.allowed) return fail(verdict.reason);
    if (!slot || !onTheClock) return fail('Every pick is already in.');

    // Claim the player only if they are still genuinely available. Doing it as
    // a conditional UPDATE means the database decides, not a prior read.
    const claimed = await tx
      .update(players)
      .set({
        draftPickNumber: slot.pickNumber,
        teamId: onTheClock.id,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(players.id, playerId),
          eq(players.isCaptain, false),
          isNull(players.draftPickNumber),
        ),
      )
      .returning({ id: players.id, fullName: players.fullName });

    if (claimed.length === 0) {
      return fail('That player is already drafted.');
    }

    const nowComplete = slot.pickNumber >= shape.totalPicks;
    if (nowComplete) {
      // is_mister_irrelevant is a generated column, so pick 13's label is
      // already set by the UPDATE above. Nothing to write for it.
      await tx
        .update(eventState)
        .set({ draftStatus: 'COMPLETE', updatedAt: new Date() })
        .where(eq(eventState.id, 1));
    }

    return {
      ok: true as const,
      player: claimed[0],
      team: onTheClock,
      slot,
      nowComplete,
      onBehalf: verdict.onBehalf,
    };
  });

  if ('error' in outcome) return outcome;

  await recordAudit({
    actor: identity,
    action: outcome.onBehalf ? 'draft.pick_on_behalf' : 'draft.pick',
    targetType: 'player',
    targetId: outcome.player.id,
    after: {
      pickNumber: outcome.slot.pickNumber,
      round: outcome.slot.round,
      teamId: outcome.team.id,
      teamName: outcome.team.name,
      playerName: outcome.player.fullName,
    },
  }, db);

  if (outcome.nowComplete) {
    await recordAudit({ actor: identity, action: 'draft.complete', targetType: 'event' }, db);
  }

  revalidateDraft();
  return {
    error: null,
    notice: `${outcome.team.name} take ${outcome.player.fullName} at ${outcome.slot.pickNumber}.`,
  };
}

// ---------------------------------------------------------------------------
// Undo — SPEC.md §5.4
// ---------------------------------------------------------------------------

export async function undoLastPick(
  _previous: DraftActionState,
  formData: FormData,
): Promise<DraftActionState> {
  const identity = await identify();
  if (!isAdmin(identity)) return fail('Admin only.');

  /*
   * Undoing the last pick of a COMPLETE draft reopens it: rosters stop being
   * final and Mister Irrelevant loses the label, mid-event, from one tap on a
   * button that sits on the draft page for all three days. The UI asks first;
   * this makes the server ask too, so a stale page or a mis-sent form cannot
   * skip the question (CLAUDE.md invariant 6).
   */
  const confirmedReopen = formData.get('confirmReopen') === 'true';

  const db = getDb();

  const outcome = await db.transaction(async (tx) => {
    const state = await lockDraft(tx);
    if (!state) return fail('No draft state.');

    if (state.draftStatus === 'COMPLETE' && !confirmedReopen) {
      return fail('The draft is complete. Confirm that you want to reopen it before undoing.');
    }

    const [last] = await tx
      .select({
        id: players.id,
        fullName: players.fullName,
        draftPickNumber: players.draftPickNumber,
        teamId: players.teamId,
      })
      .from(players)
      .where(isNotNull(players.draftPickNumber))
      .orderBy(desc(players.draftPickNumber))
      .limit(1);

    if (!last) return fail('There are no picks to undo.');

    // Clearing draft_pick_number also clears is_mister_irrelevant, because that
    // column is generated from it. That is the whole point of SPEC.md §4.1.
    await tx
      .update(players)
      .set({ draftPickNumber: null, teamId: null, updatedAt: new Date() })
      .where(eq(players.id, last.id));

    // A completed draft reopens: the last pick no longer exists.
    const reopened = state.draftStatus === 'COMPLETE';
    if (reopened) {
      await tx
        .update(eventState)
        .set({ draftStatus: 'LIVE', updatedAt: new Date() })
        .where(eq(eventState.id, 1));
    }

    return { ok: true as const, last, reopened };
  });

  if ('error' in outcome) return outcome;

  await recordAudit({
    actor: identity,
    action: 'draft.undo_pick',
    targetType: 'player',
    targetId: outcome.last.id,
    before: {
      pickNumber: outcome.last.draftPickNumber,
      teamId: outcome.last.teamId,
      playerName: outcome.last.fullName,
    },
    after: { pickNumber: null, teamId: null, reopenedDraft: outcome.reopened },
  }, db);

  revalidateDraft();
  return {
    error: null,
    notice: `Undid pick ${outcome.last.draftPickNumber} — ${outcome.last.fullName} is back in the pool.`,
  };
}

// ---------------------------------------------------------------------------
// Status and pause — SPEC.md §5.1, §5.4
// ---------------------------------------------------------------------------

export async function setDraftStatus(
  _previous: DraftActionState,
  formData: FormData,
): Promise<DraftActionState> {
  const identity = await identify();
  if (!isAdmin(identity)) return fail('Admin only.');

  const requested = String(formData.get('status') ?? '');
  if (requested !== 'NOT_STARTED' && requested !== 'LIVE' && requested !== 'COMPLETE') {
    return fail('Unknown status.');
  }

  const db = getDb();
  const outcome = await db.transaction(async (tx) => {
    const state = await lockDraft(tx);
    if (!state) return fail('No draft state.');

    const shape = await rosterShape(tx);

    // Only guard the transitions that would corrupt the roster. Everything else
    // is the admin's call.
    if (requested === 'NOT_STARTED' && shape.picksMade > 0) {
      return fail('Undo the picks first — there are picks on the board.');
    }
    if (requested === 'COMPLETE' && shape.picksMade < shape.totalPicks) {
      return fail(
        `Only ${shape.picksMade} of ${shape.totalPicks} picks are in. The draft completes itself on the last pick.`,
      );
    }

    await tx
      .update(eventState)
      .set({ draftStatus: requested, draftPaused: false, updatedAt: new Date() })
      .where(eq(eventState.id, 1));

    return { ok: true as const, from: state.draftStatus, to: requested };
  });

  if ('error' in outcome) return outcome;

  await recordAudit({
    actor: identity,
    action: 'draft.set_status',
    targetType: 'event',
    before: { draftStatus: outcome.from },
    after: { draftStatus: outcome.to },
  }, db);

  revalidateDraft();
  return { error: null, notice: `Draft is now ${outcome.to.toLowerCase().replace('_', ' ')}.` };
}

export async function setDraftPaused(
  _previous: DraftActionState,
  formData: FormData,
): Promise<DraftActionState> {
  const identity = await identify();
  if (!isAdmin(identity)) return fail('Admin only.');

  const paused = String(formData.get('paused') ?? '') === 'true';

  const db = getDb();
  await db
    .update(eventState)
    .set({ draftPaused: paused, updatedAt: new Date() })
    .where(eq(eventState.id, 1));

  await recordAudit({
    actor: identity,
    action: paused ? 'draft.pause' : 'draft.resume',
    targetType: 'event',
  }, db);

  revalidateDraft();
  return { error: null, notice: paused ? 'Draft paused.' : 'Draft resumed.' };
}

// ---------------------------------------------------------------------------
// The pick order — SPEC.md §5.1
// ---------------------------------------------------------------------------

/**
 * "Admin manually enters the pick order (1–4) for the four captains."
 *
 * The form sends the team ids from first pick to last, as the admin arranged
 * them. Nothing here chooses an order — SPEC.md §12 rejects a randomizer, and
 * the order is decided offline.
 *
 * It was only settable in scripts/seed-data.ts, which meant re-seeding to
 * change it — and a re-seed wipes every card and photo and re-issues every
 * link. The order is usually settled after people have filled those in.
 */
export async function setDraftOrder(
  _previous: DraftActionState,
  formData: FormData,
): Promise<DraftActionState> {
  const identity = await identify();

  const submitted = formData.getAll('teamId').map((value) => String(value));
  if (submitted.some((teamId) => !isUuid(teamId))) return fail('That order is not readable.');

  const db = getDb();

  let outcome;
  try {
    outcome = await db.transaction(async (tx) => {
      const state = await lockDraft(tx);
      const shape = await rosterShape(tx);

      const allowed = authorizeDraftOrderChange({
        isAdmin: isAdmin(identity),
        status: (state?.draftStatus ?? 'NOT_STARTED') as 'NOT_STARTED' | 'LIVE' | 'COMPLETE',
        picksMade: shape.picksMade,
      });
      if (!allowed.allowed) return fail(allowed.reason);

      const current = await tx
        .select({ id: teams.id, name: teams.name })
        .from(teams)
        .orderBy(asc(teams.draftPosition));

      const valid = validateDraftOrder(
        current.map((team) => team.id),
        submitted,
      );
      if (!valid.allowed) return fail(valid.reason);

      const nameOf = new Map(current.map((team) => [team.id, team.name]));
      const before = current.map((team) => team.name);
      const after = submitted.map((teamId) => nameOf.get(teamId) ?? teamId);

      if (current.every((team, index) => team.id === submitted[index])) {
        return { ok: true as const, changed: false, before, after };
      }

      /*
       * Every check is above this line; nothing below may refuse.
       *
       * Re-ordering is a permutation over the same positions, so each update
       * leaves two teams on one position until the next one lands. The unique
       * constraint is DEFERRABLE for exactly this (migration 0007) and is
       * checked once, at commit. SET CONSTRAINTS is scoped to the transaction,
       * so it is safe through a transaction-mode pooler (SPEC.md §16.3).
       */
      await tx.execute(sql`set constraints teams_draft_position_key deferred`);
      for (const [index, teamId] of submitted.entries()) {
        await tx
          .update(teams)
          .set({ draftPosition: index + 1, updatedAt: new Date() })
          .where(eq(teams.id, teamId));
      }

      return { ok: true as const, changed: true, before, after };
    });
  } catch (error) {
    // The database has not had migration 0007 yet: the constraint is still a
    // plain unique index, which cannot be deferred. Say so, rather than a 500.
    if (isMissingDeferrableConstraint(error)) {
      return fail(
        'The database needs migrating before the pick order can be changed here. Run npm run db:migrate, then try again.',
      );
    }
    throw error;
  }

  if ('error' in outcome) return outcome;

  if (outcome.changed) {
    await recordAudit({
      actor: identity,
      action: 'draft.set_order',
      targetType: 'event',
      before: { order: outcome.before },
      after: { order: outcome.after },
    }, db);
  }

  revalidateDraft();
  return {
    error: null,
    notice: outcome.changed
      ? `Pick order saved: ${outcome.after.join(', then ')}.`
      : 'That is already the pick order.',
  };
}

/** Postgres refusing to defer teams_draft_position_key, anywhere in the cause chain. */
function isMissingDeferrableConstraint(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current instanceof Error && depth < 5; depth += 1) {
    if (
      current.message.includes('teams_draft_position_key') &&
      /does not exist|not deferrable/.test(current.message)
    ) {
      return true;
    }
    current = current.cause;
  }
  return false;
}

// ---------------------------------------------------------------------------

function fail(error: string): DraftActionState {
  return { error, notice: null };
}

function revalidateDraft() {
  revalidatePath('/draft');
  revalidatePath('/');
}
