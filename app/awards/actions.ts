'use server';

import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';

import { recordAudit } from '@/lib/audit';
import { identify, isAdmin } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { eventState } from '@/lib/db/schema';
import { readEventState } from '@/lib/draft-state';

export type AwardsState = { error: string | null; notice: string | null };

/**
 * Shows the awards to everyone, or hides them again — SPEC.md §17.6. Admin
 * only: the page keeps them from everybody else until this is tapped, so the
 * check that matters is here and not in which button a page drew.
 *
 * Hiding is the undo, and both are logged.
 */
export async function setAwardsRevealed(
  _previous: AwardsState,
  formData: FormData,
): Promise<AwardsState> {
  const identity = await identify();
  if (!isAdmin(identity)) return { error: 'Admin only.', notice: null };

  const reveal = String(formData.get('reveal') ?? '') === '1';

  const db = getDb();
  const current = await readEventState(db);
  const already = current?.awardsRevealedAt != null;

  if (reveal === already) {
    return { error: null, notice: reveal ? 'They are already on show.' : 'They are already hidden.' };
  }

  await db
    .update(eventState)
    .set({ awardsRevealedAt: reveal ? new Date() : null, updatedAt: new Date() })
    .where(eq(eventState.id, 1));

  await recordAudit(
    { actor: identity, action: reveal ? 'awards.reveal' : 'awards.hide', targetType: 'event' },
    db,
  );

  revalidatePath('/awards');
  revalidatePath('/');
  return {
    error: null,
    notice: reveal ? 'Revealed. Everyone can see them now.' : 'Hidden again. Only you can see them.',
  };
}
