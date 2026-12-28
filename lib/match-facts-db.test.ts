import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { config as loadEnv } from 'dotenv';
import { Pool } from 'pg';

import { getDb } from '@/lib/db';
import { requireSeededRoster } from '@/lib/db/require-seeded';
import { scheduleGame } from '@/lib/engine/persist';

import { loadMatchFacts } from './match-facts-db';

loadEnv({ path: ['.env.local', '.env'], quiet: true });

/*
 * The results feed reads "the newest few finished matches". A bye is a finished
 * match too — completed the moment its bracket is built (SPEC.md §6.1) — so a
 * bracket with byes puts a block of them at the very top of that list. This
 * checks the feed's LIMIT counts results, not byes.
 *
 * scheduleGame() runs its own transaction, so this cannot be wrapped in a
 * rollback. Like lib/engine/persist.test.ts it makes a game of its own and
 * deletes it afterwards; entries and matches cascade, and no other game is
 * touched. The times it writes are far in the future so that nothing already
 * in the database can be newer.
 */

let pool: Pool;

before(async () => {
  const connectionString = process.env.DATABASE_URL;
  assert.ok(connectionString, 'DATABASE_URL is not set');
  pool = new Pool({ connectionString, max: 1 });
  await requireSeededRoster(pool);
});

after(async () => {
  await pool?.end();
});

describe('loadMatchFacts with a limit', () => {
  it('counts results, not the byes a bracket was built with', async () => {
    const client = await pool.connect();
    let gameId: string | null = null;

    try {
      // Three entries a team is twelve entries: a sixteen-slot bracket, four byes.
      const game = await client.query(
        `insert into games (name, format, entries_per_team, points_matrix, status)
         values ('__test__ feed byes', 'SINGLE_ELIM', 3, '{"1":100}'::jsonb, 'DRAFT')
         returning id`,
      );
      gameId = game.rows[0].id as string;
      const scheduled = await scheduleGame(gameId);
      assert.ok(scheduled.ok, 'the throwaway bracket should schedule');

      const byes = await client.query(
        `select m.id from matches m
         where m.game_id = $1 and m.status = 'COMPLETE'
           and (select count(*) from match_participants p where p.match_id = m.id and p.entry_id is not null) < 2`,
        [gameId],
      );
      assert.ok(byes.rowCount && byes.rowCount >= 4, `expected byes, found ${byes.rowCount}`);

      // One match really played — and before the byes were stamped, which is
      // the order things happen in: the bracket is built, then people play.
      const ready = await client.query(
        `select id from matches where game_id = $1 and status = 'READY' order by round, slot limit 1`,
        [gameId],
      );
      const playedId = ready.rows[0].id as string;
      await client.query(
        `update matches set status = 'COMPLETE', completed_at = '2999-01-01T00:00:00Z' where id = $1`,
        [playedId],
      );
      await client.query(
        `update match_participants set is_winner = (slot = 0), score = case when slot = 0 then 10 else 4 end
         where match_id = $1`,
        [playedId],
      );
      await client.query(
        `update matches set completed_at = '2999-01-02T00:00:00Z'
         where game_id = $1 and status = 'COMPLETE' and id <> $2`,
        [gameId, playedId],
      );

      // The newest finished row is now a bye. The newest RESULT is the match above.
      const [newest] = await loadMatchFacts(getDb(), { limit: 1 });
      assert.equal(newest?.matchId, playedId, 'a bye took the place of a result');
      assert.equal(newest.sides.length, 2);

      // And with room for all of them, no bye is in the list at all.
      const several = await loadMatchFacts(getDb(), { limit: 9 });
      const fromThisGame = several.filter((fact) => fact.gameId === gameId);
      assert.deepEqual(
        fromThisGame.map((fact) => fact.matchId),
        [playedId],
      );
    } finally {
      if (gameId) await client.query('delete from games where id = $1', [gameId]).catch(() => {});
      client.release();
    }
  });
});
