'use server';

import { revalidatePath } from 'next/cache';

import type { AdminActionState } from './state';

import { eq } from 'drizzle-orm';

import { parseAnnouncement } from '@/lib/announcement';
import { recordAudit } from '@/lib/audit';
import { getDb } from '@/lib/db';
import { eventState, players } from '@/lib/db/schema';
import { readEventState } from '@/lib/draft-state';
import { parsePlayerIdentity } from '@/lib/profile';
import { isUuid } from '@/lib/uuid';
import {
  clientIp,
  elevateToAdmin,
  identify,
  isAdmin,
  issueCredential,
  revokeCredential,
} from '@/lib/auth';

/**
 * Server-side authorization on every action. SPEC.md §6 of CLAUDE.md: never
 * rely on a hidden or disabled button to prevent an action.
 */
async function requireAdmin() {
  const identity = await identify();
  if (!isAdmin(identity)) return null;
  return identity;
}

/**
 * Issue, re-issue, or revoke one person's credential.
 *
 * One action rather than two so there is one piece of state and therefore one
 * message. With two useActionState hooks the stale notice from whichever ran
 * first kept winning, and the admin saw "new link issued" after a revoke.
 */
export async function manageCredential(
  _previous: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const actor = await requireAdmin();
  if (!actor) return { error: 'Not allowed.', notice: null };

  const playerId = String(formData.get('playerId') ?? '');
  const operation = String(formData.get('operation') ?? '');

  if (!isUuid(playerId)) return { error: 'Missing player.', notice: null };
  if (operation !== 'issue' && operation !== 'revoke') {
    return { error: 'Unknown operation.', notice: null };
  }

  if (operation === 'revoke') {
    await revokeCredential(playerId);
    await recordAudit({
      actor,
      action: 'credential.revoke',
      targetType: 'player',
      targetId: playerId,
    });
    revalidatePath('/admin');
    // Say what this does not do. The session cookie is signed, not looked up,
    // so a device that already used the link keeps its 90 days — README, "Locking
    // someone out".
    return {
      error: null,
      notice:
        'Revoked. That link and code no longer work. A phone already signed in with them stays signed in.',
    };
  }

  await issueCredential(playerId);
  await recordAudit({
    actor,
    action: 'credential.issue',
    targetType: 'player',
    targetId: playerId,
  });
  revalidatePath('/admin');
  return {
    error: null,
    notice:
      'New link and code issued. Any previous ones stopped working. A phone already signed in with them stays signed in.',
  };
}

/** Break-glass elevation. Requires an existing identity, so the audit log keeps an actor. */
export async function elevate(
  _previous: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const credential = String(formData.get('credential') ?? '');
  const result = await elevateToAdmin(credential, await clientIp());

  if (result.ok) {
    const actor = await identify();
    await recordAudit({ actor, action: 'admin.elevate', targetType: 'session' });
    revalidatePath('/admin');
    return { error: null, notice: 'Elevated.' };
  }

  if (result.reason === 'RATE_LIMITED') {
    const seconds = result.retryAfterSeconds ?? 60;
    return { error: `Too many tries. Wait ${seconds}s.`, notice: null };
  }
  if (result.reason === 'NOT_SIGNED_IN') {
    return { error: 'Use your own link or code first, then come back here.', notice: null };
  }
  return { error: 'Wrong credential.', notice: null };
}

/**
 * Corrects a player's name or email. Admin only, and logged.
 *
 * Both came from the seed file and could only be changed by editing it and
 * re-seeding, which wipes every card and photo and re-issues every link — a
 * heavy price for a misspelt surname. Nothing else about the person changes:
 * their link, code, team and card all stay as they are.
 */
export async function savePlayerIdentity(
  _previous: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const actor = await requireAdmin();
  if (!actor) return { error: 'Not allowed.', notice: null };

  const playerId = String(formData.get('playerId') ?? '');
  if (!isUuid(playerId)) return { error: 'Missing player.', notice: null };

  const parsed = parsePlayerIdentity(formData);
  if (!parsed.ok) return { error: parsed.errors.join(' '), notice: null };

  const db = getDb();
  const [before] = await db
    .select({ fullName: players.fullName, email: players.email })
    .from(players)
    .where(eq(players.id, playerId))
    .limit(1);
  if (!before) return { error: 'That player no longer exists.', notice: null };

  if (before.fullName === parsed.values.fullName && before.email === parsed.values.email) {
    return { error: null, notice: 'Nothing to change.' };
  }

  try {
    await db
      .update(players)
      .set({ ...parsed.values, updatedAt: new Date() })
      .where(eq(players.id, playerId));
  } catch (error) {
    // players_email_key. Two people on one address would make "copy all as
    // mailto" send one of them the other's link.
    if (mentionsConstraint(error, 'players_email_key')) {
      return { error: 'Somebody else already has that email address.', notice: null };
    }
    throw error;
  }

  await recordAudit({
    actor,
    action: 'player.identity_update',
    targetType: 'player',
    targetId: playerId,
    before,
    after: parsed.values,
  }, db);

  revalidatePath('/admin');
  revalidatePath(`/admin/players/${playerId}`);
  revalidatePath(`/players/${playerId}`);
  return { error: null, notice: `Saved as ${parsed.values.fullName}.` };
}

/** Whether a (possibly wrapped) database error names this constraint. */
function mentionsConstraint(error: unknown, constraint: string): boolean {
  let current: unknown = error;
  for (let depth = 0; current instanceof Error && depth < 5; depth += 1) {
    if (current.message.includes(constraint)) return true;
    current = current.cause;
  }
  return false;
}

/**
 * Posts, replaces or takes down the announcement — SPEC.md §17.4. Admin only,
 * and logged with the text it replaced, which is what makes taking one down
 * reversible: the old words are in the audit log, and still in the box.
 */
export async function saveAnnouncement(
  _previous: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const actor = await requireAdmin();
  if (!actor) return { error: 'Not allowed.', notice: null };

  const operation = String(formData.get('operation') ?? '');
  if (operation !== 'post' && operation !== 'clear') {
    return { error: 'Unknown operation.', notice: null };
  }

  const db = getDb();
  const current = (await readEventState(db))?.announcement ?? null;

  if (operation === 'clear') {
    if (current === null) return { error: null, notice: 'There is nothing up to take down.' };

    await db
      .update(eventState)
      .set({ announcement: null, announcementAt: null, updatedAt: new Date() })
      .where(eq(eventState.id, 1));

    await recordAudit(
      { actor, action: 'announcement.clear', targetType: 'event', before: { text: current } },
      db,
    );
    revalidateAnnouncement();
    return { error: null, notice: 'Taken down. The words are still in the box if you want them back.' };
  }

  const parsed = parseAnnouncement(formData.get('text'));
  if (!parsed.ok) return { error: parsed.error, notice: null };

  if (parsed.text === current) return { error: null, notice: 'That is already up.' };

  await db
    .update(eventState)
    .set({ announcement: parsed.text, announcementAt: new Date(), updatedAt: new Date() })
    .where(eq(eventState.id, 1));

  await recordAudit(
    {
      actor,
      action: 'announcement.post',
      targetType: 'event',
      before: current === null ? undefined : { text: current },
      after: { text: parsed.text },
    },
    db,
  );
  revalidateAnnouncement();
  return { error: null, notice: 'Posted. Every phone shows it within ten seconds.' };
}

function revalidateAnnouncement() {
  revalidatePath('/admin');
  revalidatePath('/');
  revalidatePath('/queue');
}

