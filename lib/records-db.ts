import { type Db, getDb } from '@/lib/db';
import { players } from '@/lib/db/schema';
import { loadMatchFacts } from '@/lib/match-facts-db';
import { playerRecords, type PlayerRecord } from '@/lib/records';

/**
 * Every player's win-loss record, derived from the match rows as they are now.
 * For pages that are opened, not polled — it reads the whole event.
 */
export async function loadPlayerRecords(db: Db = getDb()): Promise<Map<string, PlayerRecord>> {
  const [facts, roster] = await Promise.all([
    loadMatchFacts(db),
    db.select({ id: players.id, teamId: players.teamId }).from(players),
  ]);
  return playerRecords(facts, roster);
}
