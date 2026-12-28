-- teams.draft_position: a unique index becomes a DEFERRABLE unique constraint.
--
-- SPEC.md §5.1 has the admin enter the pick order. Re-ordering four teams over
-- the values 1-4 is a permutation, so every intermediate step repeats a
-- position; the check constraint leaves no spare value to park one on, and a
-- plain unique index is checked row by row. Deferred, the constraint is checked
-- once at commit instead. INITIALLY IMMEDIATE, so everything that does not ask
-- for deferral behaves exactly as before.
--
-- The DEFERRABLE clause is written by hand: Drizzle has no syntax for it, so a
-- regenerated migration would drop it. lib/db/schema.test.ts checks it is here.
DROP INDEX "teams_draft_position_key";--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_draft_position_key" UNIQUE("draft_position") DEFERRABLE INITIALLY IMMEDIATE;
