import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';

import * as schema from '../lib/db/schema';
import { KEPT_TABLES, WIPED_TABLES } from './seed-wipe';

/*
 * A reset has to leave nothing behind that points at a roster which no longer
 * exists.
 *
 * It used to leave the games. Entries cascade from teams, so wiping the teams
 * emptied every bracket while the game and its matches survived — a reseed left
 * games on the board with matches nobody was in, some of them still READY and
 * so still in the queue.
 *
 * This reads the schema instead of running the wipe. Running it would mean
 * deleting the whole roster inside a transaction while the other database tests
 * are using it, and the question here is structural anyway: is every table
 * either wiped, emptied by a cascade from one that is, or kept on purpose?
 * A table added later fails this until someone decides which.
 */

type TableFacts = {
  name: string;
  references: { table: string; onDelete: string; notNull: boolean }[];
};

const tables: TableFacts[] = Object.values(schema as Record<string, unknown>)
  .filter((value): value is PgTable => value instanceof PgTable)
  .map((table) => {
    const config = getTableConfig(table);
    return {
      name: config.name,
      references: config.foreignKeys.map((foreignKey) => {
        const reference = foreignKey.reference();
        return {
          table: getTableConfig(reference.foreignTable).name,
          onDelete: foreignKey.onDelete ?? 'no action',
          notNull: reference.columns.every((column) => column.notNull),
        };
      }),
    };
  });

const wipedInOrder = WIPED_TABLES.map((table) => getTableConfig(table).name);

/**
 * Every table left empty by deleting `deleted`: those tables themselves, plus
 * anything whose rows all hang off one of them through a NOT NULL, ON DELETE
 * CASCADE foreign key. A nullable cascade does not count — a row holding null
 * there survives.
 */
function emptiedBy(deleted: string[]): Set<string> {
  const emptied = new Set(deleted);
  let grew = true;
  while (grew) {
    grew = false;
    for (const table of tables) {
      if (emptied.has(table.name)) continue;
      const cascades = table.references.some(
        (reference) =>
          reference.onDelete === 'cascade' && reference.notNull && emptied.has(reference.table),
      );
      if (cascades) {
        emptied.add(table.name);
        grew = true;
      }
    }
  }
  return emptied;
}

describe('a reset leaves nothing behind', () => {
  it('finds the schema at all', () => {
    // Guards against the filter matching nothing and everything below passing
    // vacuously.
    assert.ok(tables.length >= 12, `expected the tables, found ${tables.length}`);
    assert.ok(tables.some((table) => table.name === 'matches'));
  });

  it('accounts for every table: wiped, emptied by a cascade, or kept for a reason', () => {
    const emptied = emptiedBy(wipedInOrder);

    for (const table of tables) {
      assert.ok(
        emptied.has(table.name) || table.name in KEPT_TABLES,
        `${table.name} survives a reset. Add it to WIPED_TABLES in scripts/seed-wipe.ts, ` +
          'or to KEPT_TABLES with the reason it may outlive the roster.',
      );
    }
  });

  it('empties the games and their brackets, not only the roster', () => {
    // The bug: teams went, entries cascaded, and the games stayed with matches
    // nobody was in.
    const emptied = emptiedBy(wipedInOrder);
    for (const name of ['games', 'entries', 'matches', 'match_participants', 'game_results']) {
      assert.ok(emptied.has(name), `${name} would survive a reset`);
    }
  });

  it('deletes in an order the foreign keys allow', () => {
    // When a table is deleted, nothing still holding rows may point at it with
    // a foreign key that refuses the delete.
    for (const [index, name] of wipedInOrder.entries()) {
      const goneAlready = emptiedBy(wipedInOrder.slice(0, index));

      for (const other of tables) {
        if (other.name === name || goneAlready.has(other.name)) continue;
        for (const reference of other.references) {
          if (reference.table !== name) continue;
          assert.ok(
            reference.onDelete === 'cascade' || reference.onDelete === 'set null',
            `deleting ${name} is refused while ${other.name} still points at it ` +
              `(on delete ${reference.onDelete}). Delete ${other.name} first.`,
          );
        }
      }
    }
  });

  it('keeps nothing that points at the roster', () => {
    const emptied = emptiedBy(wipedInOrder);
    for (const name of Object.keys(KEPT_TABLES)) {
      const table = tables.find((candidate) => candidate.name === name);
      assert.ok(table, `${name} is on KEPT_TABLES but is not a table`);
      assert.deepEqual(
        table.references.filter((reference) => emptied.has(reference.table)),
        [],
        `${name} is kept but references a table the reset empties`,
      );
    }
  });

  it('gives a reason for each kept table', () => {
    for (const [name, reason] of Object.entries(KEPT_TABLES)) {
      assert.ok(reason.trim().length > 20, `${name} needs a real reason, not "${reason}"`);
    }
  });
});
