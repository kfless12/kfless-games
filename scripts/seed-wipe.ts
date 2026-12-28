import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { auditLog, credentials, games, images, players, teams } from '../lib/db/schema';

/*
 * What SEED_RESET=1 removes before the roster is written again.
 *
 * Separate from scripts/seed.ts so scripts/seed-wipe.test.ts can check the list
 * against the schema without running a seed.
 *
 * Games are on it, and that was the bug this file exists to prevent. Entries
 * cascade from teams, so deleting the teams quietly emptied every bracket while
 * the games and their matches stayed: a reseed left "Beer Pong" on the games
 * tab with fifteen matches and nobody in them, three of them still READY and
 * therefore sitting in the queue. Swapping the placeholder roster for the real
 * one is exactly when that happens.
 */

type Tx = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0];

/**
 * Emptied explicitly, in this order. Everything else is either cascaded from
 * one of these or on KEPT_TABLES below — the test fails on a table that is
 * neither, so a table added later cannot be forgotten here.
 *
 * Order matters in one place: teams.captain_id is ON DELETE RESTRICT, so teams
 * go before players.
 */
export const WIPED_TABLES = [games, auditLog, credentials, images, teams, players] as const;

/** Tables a reset deliberately leaves alone, and why. */
export const KEPT_TABLES: Record<string, string> = {
  event_state:
    'One row: the draft status and the announcement. The seed resets it (draft to NOT_STARTED, announcement cleared) rather than deleting it.',
  auth_attempts:
    'Rate-limit history per IP. It is about devices rather than the roster, and prunes itself.',
};

export async function wipeEvent(tx: Tx): Promise<void> {
  for (const table of WIPED_TABLES) {
    await tx.delete(table);
  }
}
