# kfless games

Mobile-first web app to run a 3-day beer Olympics: 17 players, 4 teams, an
online snake draft, and a tournament engine with a live "up next" queue.

`SPEC.md` is the source of truth. `CLAUDE.md` holds the working rules.

**Status: built and deployed.** Build order is SPEC.md §14; every phase is
done.

It runs on **Cloudflare Workers** at `https://kflessgames.kevin-flessa.com`
with a managed Postgres (SPEC.md §16) — see
[Hosting: Cloudflare Workers](#hosting-cloudflare-workers). The `Dockerfile`
is the full local run and the fallback host.

## Running the event — the short version

Everything below is explained further down; this is the order to do it in.

**Once, before anyone gets a link**

1. Copy `scripts/roster-example.csv` to `roster.csv` and fill it in: 17 names
   and emails, who is the admin, and on each captain's row their team's name,
   colour (`#rrggbb`) and pick order.

   **This repository is public, so the real names and emails go only in that
   file.** Git ignores any CSV with "roster" in its name. Keep the word in the
   name, and never put a real person in `scripts/seed-data.ts`.
2. Migrate the live database and load the roster. Use the **direct**
   (non-pooling) URL for both:

   ```bash
   DATABASE_URL='<direct url>' npm run db:migrate
   ```

   ```bash
   ROSTER_FILE=roster.csv DATABASE_URL='<direct url>' npm run db:reset
   ```

   It prints `roster: roster.csv`. Without `ROSTER_FILE` it loads the
   placeholder names.

   `db:reset` wipes the whole event — roster, links, photos, games, results.
   It is for now. After people have filled in cards, fix things in the app
   instead: a name or email at `/admin/players/<id>`, the pick order on
   `/draft`.
3. Deploy with `npm run cf:deploy`.
4. Read your own admin link out of the database
   ([Getting in as admin](#getting-in-as-admin-once-it-is-deployed)) and open
   it on the real hostname.
5. On `/admin`, tap **Email** on each row. It opens your mail app with that
   person's link and backup code written out.

**Before the draft**

6. `/admin` shows whose card is unfinished. Their own dashboard nags them too.
7. On `/draft`, put the teams in the pick order you decided and save. It locks
   when the draft starts.
8. Tap **Start the draft**. Boards that are already open go live by themselves.

**Each day**

9. Back up before the first game and after the last:

   ```bash
   DATABASE_URL='<direct url>' npm run db:backup
   ```

10. Add the day's games in `/admin/games` and tap **Schedule** on each. For
    beer pong, captains tap **Set lineups** on the game's page.
11. Captains start matches from the queue and report them. When a game is all
    played, **Open** it and tap **Mark complete & score** — that is what puts
    its points on the board.
12. Wrong result: **Fix this result** on the match. Wrong table: edit the
    game's station and its matches move with it.
13. Put `/tv` on a television or a propped-up tablet (sign it in with any code
    first). Need everyone's attention? Type an **Announcement** on `/admin`.

**At the end**

14. Open `/awards`. Only you can see it. Read them out, then tap **Reveal to
    everyone**.

**Check once, well ahead**

- The Cloudflare plan. The Free plan allows 10 ms of CPU per request and
  100,000 requests a day ([Costs and limits](#costs-and-limits)).
- That the Postgres provider's free tier does not expire mid-event.
- The whole thing, locally: `npm run db:demo`, then `npm run db:dry-run`, and
  click through it.

## Stack

Next.js 16 (App Router) · TypeScript · Tailwind v4 · PostgreSQL 17 · Drizzle · Docker

## Local development

Postgres runs in Docker; Next runs on the host.

```bash
cp .env.example .env
# fill in SESSION_SECRET and ADMIN_CREDENTIAL — both are required now:
#   openssl rand -hex 32
npm install
npm run db:up             # start Postgres (host port 5433)
npm run db:migrate        # apply migrations
npm run db:seed           # 17 players, 4 teams, 17 credentials
npm run dev               # http://localhost:3000
```

For a database you can actually look at — 17 avatars, bios and rating lines, plus
team logos — use `npm run db:demo` instead of `db:seed`. It is deterministic, so
a reseed produces identical data. Placeholder profiles are deliberately **off**
in the normal seed: at the real event an invented stat line nobody wrote is
worse than an obviously empty card.

Then open `/admin` as the seeded admin to get everyone's join link. To find the
admin's own link before you have a session:

```bash
docker compose exec -T db psql -U kfless -d kfless_games -tAc "select '/join/'||c.token from credentials c join players p on p.id=c.player_id where p.is_admin and c.revoked_at is null"
```

The compose Postgres publishes **host port 5433**, not 5432, to avoid clashing
with a Postgres already installed on the machine. Inside the compose network the
port is the normal 5432.

## Full containerised run

Closest thing to production. Builds the app image, runs migrations to
completion, then starts the app.

```bash
docker compose up --build
```

## Scripts

| Command | Does |
|---|---|
| `npm run dev` | Next dev server |
| `npm run build` | Production build (standalone output) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm test` | All tests (needs the compose Postgres up, migrated **and seeded** — the database tests mutate seeded rows inside a rolled-back transaction) |
| `npm run test:unit` | Pure-logic tests only, no database (skips every test file that imports `pg`) |
| `npm run test:watch` | Tests in watch mode |
| `npm run db:up` / `db:down` | Start / stop the compose Postgres |
| `npm run db:generate` | Generate a migration from `lib/db/schema.ts` |
| `npm run db:migrate` | Apply pending migrations |
| `npm run db:seed` | Seed the placeholder roster, or the CSV named by `ROSTER_FILE` |
| `npm run db:reset` | Wipe the **whole event** and reseed (`SEED_RESET=1`) — roster, links, photos, audit log, and every game and result |
| `npm run db:demo` | Wipe, reseed, **and** fill placeholder avatars/bios/ratings |
| `npm run db:dry-run` | A completed draft **plus** a 3-day event played up to the middle of day three, for looking at the UI |
| `npm run db:backup` | `pg_dump` the whole event database into `backups/` (see [Backups](#backups)) |
| `npm run db:studio` | Drizzle Studio |
| `npm run cf:build` | Build the Cloudflare Worker (SPEC.md §16) |
| `npm run cf:preview` | Build and run the Worker locally in `workerd` |
| `npm run cf:deploy` | Build and deploy the Worker (needs Node 22+) |

## Backups

There is no second chance at the event, so the database gets dumped to a file
on a schedule a person can keep: **once before each day starts and once after
it ends**, from the admin's laptop, against the real `DATABASE_URL`.

```bash
npm run db:backup
```

Use the database's **direct** connection string, not the pooling one the
Worker uses: `pg_dump` needs a session-level connection, and a transaction-mode
pooler (Neon's `-pooler` host, PgBouncer) will refuse it or fail partway. The
script removes a failed dump rather than leaving a file that looks like one.

That writes `backups/kfless-games-<utc-timestamp>.dump`, a compressed
`pg_dump` custom-format file. All state lives in Postgres (SPEC.md §10.2) —
results, the draft, the audit log and every photo — so that one file is the
whole event. It is gitignored; copy it somewhere that is not the laptop.

To restore, point `DATABASE_URL` at an **empty** database (drop and recreate,
or a fresh one) and run:

```bash
pg_restore --no-owner --no-privileges -d "$DATABASE_URL" backups/<file>.dump
```

Then redeploy or restart the app; nothing is cached in the process, so it
reads the restored state on the next request. Join links survive a restore —
credentials are rows like everything else.

The script uses a local `pg_dump` if it is at least version 18 (the live
server's version — an older `pg_dump` refuses a newer server), and otherwise
runs `pg_dump` from the `postgres:18-alpine` image through Docker, which the
dev setup already needs. `SERVER_MAJOR` at the top of the script is the number
to bump if the provider upgrades Postgres.

## Layout

```
app/                 routes (App Router)
  globals.css        the design system — tokens and component classes
  ui.tsx             shared chrome: header, section heading, marks, badges
  bottom-nav.tsx     the four-item nav from §11
  page.tsx           the player dashboard (§7.2)
  queue/             all stations, start/bump controls
  poller.tsx         shared 10s poller with a reconnecting state
  keep-form.ts       submits a form without React clearing it on a refusal
  api/pulse/         reachability check the poller can fail against
  draft/             draft board, picks, admin controls, 5s polling
  games/             the games list, per-game match list, result entry
  games/bracket-view.tsx  the bracket, horizontally scrolled (§11)
  games/[id]/lineup/  captains assign players to entries (§4.4)
  standings/         the leaderboard, every team a link to its profile
  teams/[id]/        team profile: identity, position, roster (§9.4)
  players/[id]/      a player's draft card, read-only and public (§9.4)
  player-card.tsx    the read-only card, shared by both profile views
  admin/games/       create/edit games, build and clear brackets
  me/                self-service profile + captain team editing
  join/              magic link redemption + 6-digit code entry
  admin/             gated admin console, credential list, edit any card
  api/health/        liveness + DB readiness endpoint
  api/images/[id]/   serves images out of Postgres
  tv/                the big screen (§17.5)
  awards/            the podium and the awards, behind the admin's reveal (§17.6)
  album/             the shared photo album (§17.8)
  results-feed.tsx   the "latest results" list (§17.2)
  reality-card.tsx   "scouting report vs reality" on a player's card (§17.1)
  announcement-banner.tsx  the announcement, as everyone sees it (§17.4)
lib/
  entries.ts         short entry labels for previews (pure, tested)
  auth.ts            THE auth module — identify() and nothing else
  session.ts         cookie format + role resolution (pure, tested)
  rate-limit.ts      backoff arithmetic (pure, tested)
  credentials.ts     token / join-code formats, shared with the seed
  images.ts          upload validation: magic bytes, dimensions, caps (tested)
  upload.ts          storing an image and cleaning up a replaced one
  profile.ts         profile field list + form parsing (tested)
  png.ts             tiny PNG encoder for the demo seed (tested)
  uuid.ts            id validation, so a bad id is a 404 not a 500
  draft.ts           snake order + pick authorization (pure, tested)
  draft-state.ts     everything the draft board reads, in one query
  games.ts           game config + points matrix parsing (pure, tested)
  scoring.ts         the leaderboard and §6.5 tie-breakers (pure, tested)
  queue.ts           station queues, "you're up", start rules (pure, tested)
  queue-db.ts        loads the queue in one pass
  game-view.ts       how a game's matches are grouped and ordered (pure, tested)
  pending-results.ts the localStorage retry queue (pure, tested)
  match-facts.ts     finished matches in one shape, for the three below (pure)
  feed.ts            the latest-results list (pure, tested)
  records.ts         win-loss records and the scouting verdict (pure, tested)
  awards.ts          the award rules, ties included (pure, tested)
  points-remaining.ts  the most a team can still win (pure, tested)
  announcement.ts    announcement text rules (pure, tested)
  draft-announce.ts  when the draft board announces a pick (pure, tested)
  album.ts           album caps and who may take a photo down (pure, tested)
  album-db.ts        loads a page of the album; stores a photo under the cap
  engine/
    seeding.ts       bracket order, same-team separation, byes
    bracket.ts       the full skeleton with every pointer wired
    replay.ts        replays results; placements; readiness
    round-robin.ts   circle method, standings, tie-breakers
    ffa.ts           one heat, placement validation
    persist.ts       writes a generated tournament into Postgres
    placement.ts     elimination order -> placements, shared by both paths
    results.ts       reporting, recursive undo, game_results
    submit.ts        who may submit (§8), and marking a game complete
  audit.ts           append-only audit trail
  env.ts             environment access, SPEC.md §10.3
  db/
    index.ts         lazy pg Pool + Drizzle client
    schema.ts        Drizzle schema, SPEC.md §4
    health.ts        connectivity check
drizzle/             generated migrations (committed)
scripts/
  migrate.ts         migration runner
  seed.ts            roster seeder, validates before writing
  seed-validate.ts   roster validation (pure, tested)
  seed-wipe.ts       what a reset removes, checked against the schema (tested)
  fake-profiles.ts   deterministic placeholder avatars/bios (tested)
  seed-data.ts       the placeholder roster
  roster-file.ts     reads the real roster from a gitignored CSV (tested)
  roster-example.csv the shape of that CSV
  dry-run.ts         plays a whole 3-day event so the UI has real data
public/logo.svg      the event mark, hand-authored SVG
```

## Look and feel

Light, high-contrast, and warm — beer-hall colours on cream paper, heavy black
rules and hard offset shadows. Light is not a default here, it is the
requirement: SPEC.md §11 points out the event is outdoors in daylight, so dark
mode is explicitly rejected as the default and the optional toggle is skipped.

`app/globals.css` holds the whole system as tokens plus a small set of component
classes (`.card`, `.card-hot`, `.card-shout`, `.btn`, `.chip`, `.display`,
`.eyebrow`, `.foam-edge`). Pages compose those; they do not invent colours.

Every text-on-background pair is at or above WCAG AA (4.5:1) at its actual size:

| Pair | Ratio |
|---|---|
| body text on paper | 18.4 |
| secondary text on paper | 7.9 |
| amber eyebrow on paper | 5.7 |
| amber-bright headline on ink | 8.1 |
| ink on amber-bright (buttons, chips, round headers) | 8.1 |
| ink on gold / silver / bronze (medals) | 6.4 / 5.7 / 5.0 |

The medals carry **ink** text, not paper. Paper on gold measured 2.88:1, which
fails at the 14px the badges use, and bronze was lightened from `#a2662f` to
`#b87333` to clear 4.5:1 against ink while still reading as bronze.

### The bracket

SPEC.md §11 names this the hard case and prescribes the fix: horizontal scroll
with a sticky round header, rather than trying to fit 8 entries on a phone.

Rounds are columns inside their own `overflow-x-auto` scroller, so the **page**
never scrolls sideways. Winners, losers and the grand final are three separate
scrollers — stacking all three into one grid at 390px is unreadable. Round
headers stick to the top of the scroller and name the stage (`W final`,
`L final`, `Final`, `Reset`) rather than only numbering it.

There are deliberately **no connector lines**. At this width they are either
hairlines nobody can see in sunlight or they crowd out the names, and the names
are the information; column position plus the bolded winner carries the shape.

Entry labels drop the word "Team" in bracket cells only — "Team Three — B" does
not fit a column and truncates to "Team Three …", losing the half that tells the
two entries apart. The colour swatch already says which team it is. Full labels
stay on the placings list and the match cards.

The grand-final reset is only played if the losers side wins the grand final, so
while it has no participants it reads "if needed" rather than "waiting" — a
finished game showing a match still waiting reads as an unfinished game.

### The game page

Ordered by what people come to it for (`lib/game-view.ts`, pure and tested):

1. **Play now** — matches with both sides known and no result, the one under
   way first, then the station's queue order. The result form is one tap away;
   it opens by itself for the match that is on and for the one a queue link
   pointed at.
2. The round-robin **table**, the **bracket**, or the free-for-all **heat**.
3. **Results**, newest first — the one most likely to need fixing is the one
   just entered. "Fix this result" opens the edit form; undo is inside it and
   still asks before it cascades.
4. **Still to come**, folded away: matches waiting on an earlier result show
   nothing the bracket does not.

It was one list in bracket order under the bracket. For beer pong that is
fifteen cards, and the match somebody was waiting at the table to report sat
several screens down.

Queue links land on the match itself: `/games/<id>?match=<match>#match-<match>`.
The hash scrolls; the query parameter is what lets the server render that card
open, since a hash never reaches it.

Match cards say who is in each entry — "Team Two — B · Kevin & Jake" — because
which pair is B is the question at the table.

Counts leave out a grand-final reset that was never needed and byes nobody
played, so a finished beer pong bracket reads 14/14, not 14/15.

### Looking at it with real data

```bash
npm run db:dry-run
```

Runs the draft to completion and then plays a three-day event from a fixed
seed: 13 picks in snake order, 6 games across all four formats, 32 matches, 28
played. Days one and two are finished and scored. Day three is left in progress
— a single-elimination bracket half-played and a heat on — so the queue, the
"you're up" banner and a game's "play now" list all have something in them.
That is what the app looks like for most of the weekend, and a dry run where
everything is finished shows none of it. Deterministic: rerunning it against
the same roster gives identical data. (A re-seed mints new team ids, and
bracket seeding breaks ties on those, so results differ after `db:demo`.)

The draft order comes from `lib/draft.ts`, not from anything invented in the
script, so the seeded board is the same snake order a live draft would produce —
position 4 ends up with picks 4, 5, 12 and 13, and five players.

## Tests

Node's built-in test runner via `tsx`. No test framework dependency.

```bash
npm run db:up && npm run db:migrate   # database tests need Postgres
npm test
```

What gets a test and what does not is in CLAUDE.md. Short version: complex
logic, anything touching undo, security-relevant code, and database invariants
that TypeScript cannot see. Not layout, not copy, not framework behaviour, and
no browser driver.

`lib/db/schema.test.ts` runs against the compose Postgres inside transactions
that always roll back. Do not point it at a database with real event data.

## Auth

Per-person magic links with a 6-digit day-of fallback (SPEC.md §3.2).

- `/join/<token>` sets a signed, httpOnly cookie for 90 days and redirects.
- `/join` takes the 6-digit code for anyone who can't find their email.
- Roles: `ADMIN` (from `players.is_admin`), `CAPTAIN` (`players.is_captain`),
  `PLAYER`. **No cookie means you see `/join` and nothing else** (SPEC.md §3.4).
- `ADMIN_CREDENTIAL` is break-glass only: it elevates an **already identified**
  person, so admin actions always have a real actor in `audit_log`.
- Credential submission is rate limited per IP in Postgres, not in memory. The
  IP is the one Cloudflare saw (`CF-Connecting-IP`), not the `X-Forwarded-For`
  a request can write for itself, and an IPv6 address counts as its /64.
  Otherwise every guess at a 6-digit code could arrive from a "new" address and
  the limit never bit — `attemptAddress()` in `lib/rate-limit.ts`.

### Locking someone out

**Revoke** on `/admin` stops that person's link and code at once. It does not
sign out a phone that already used them: the session cookie is signed rather
than looked up, so it stays good for its 90 days. The console says this when
you revoke.

To end every session — a link got forwarded to someone who should not have
it — give the Worker a new session secret:

```bash
openssl rand -hex 32 | npx wrangler secret put SESSION_SECRET
```

Everybody is signed out, and everybody's link and code still work, so they tap
once and are back. Revoke or re-issue the leaked one first, or it gets them
back in too.

### Nothing is readable without a credential

This was reversed partway through. The app used to be publicly readable, which
was wrong for what it holds: 17 real people's photographs, full names, home
towns, colleges and self-written scouting reports, on a guessable URL on the
public internet. Nobody agreed to publish that, and there was nothing on the
other side of the trade — the audience is the 17 guests and all of them have a
link.

- Every page but `/join` calls `requireIdentity()` and redirects there without a
  credential.
- `/api/images/<id>` checks too and answers **404** without one. The ids are in
  the page source, so an open image route would undo the gate on every page
  showing a face. Responses are `private` + `Vary: Cookie` so the CDN cannot
  hold a copy and serve it onward.
- `/api/health` and `/api/pulse` stay open — a liveness probe runs before any
  cookie exists, and pulse returns the string `ok` and touches no database.

The gate is **per-page, not middleware**, deliberately. `lib/session.ts` signs
with `node:crypto`, which the edge runtime does not provide; and a middleware
that only checks a cookie is *present* is satisfied by `kfless_session=anything`,
so the real check has to run where the data is read.

The weakness of a per-page gate is forgetting a page, so
`lib/route-guard.test.ts` walks the route tree and fails on anything neither
gated nor on an explicit, reasoned public list. Adding a page without a gate
breaks `npm test` immediately.

## Navigation and profiles

SPEC.md §11's bottom nav is **five items**: Queue · Games · Standings · Draft ·
Me. It was four, with "Games & Standings" sharing a slot — in practice the
leaderboard sat on top and the games list underneath it, so the games were
buried under the table. "Who is winning" and "what is being played" are
different questions and now get a tab each. Five still clears the 44px tap
target at 390px, at 78px each.

Everything is tappable through to a profile (SPEC.md §9.4). All of it needs a
credential (§3.4) — "read-only" below means you cannot edit someone else's card,
not that a stranger may read it:

- **Standings** → tap a team → its profile: logo, motto, position, points per
  game, and the roster → tap a player → their draft card.
- **Draft** → every player name links to their card, from the pool, the rosters
  and the pick history. This matters most *after* the draft: the pool is empty
  from the last pick onward, so before this the scouting cards were unreachable
  for the rest of the weekend.

The team page derives its points from the same `buildLeaderboard` call
`/standings` uses rather than a query of its own, so the two cannot disagree.

Ratings render as bars rather than bare numbers, because they are self-reported
and decorative — a precise number invites people to read them as data that feeds
something, and it feeds nothing (CLAUDE.md invariant 7).

### Fixing a name, and sending the links

`/admin/players/<id>` lets the admin correct a player's **name and email**, as
well as their card. Both come from the seed and were otherwise fixable only by
re-seeding. Nothing else about the person changes — link, code, team and card
all stay. Players cannot change their own; the nickname is theirs.

Each row in the credential list has an **Email** button: a `mailto:` link that
opens your own mail app with that person's link and backup code written out.
No email service, per SPEC.md §3.2 — it is still sent from your inbox.

### Who can edit a team

`/me` shows the team form via `canActForTeam()`, not a `role === 'CAPTAIN'`
comparison. `resolveRole()` returns `ADMIN` for anyone with `is_admin`, so an
admin who is *also* a captain never equals `'CAPTAIN'` and silently lost the
team form — the exact trap CLAUDE.md invariant 5 exists to prevent. The helper
is the only thing that knows ADMIN sits above CAPTAIN.

## Lineups, and who the queue talks to

SPEC.md §4.4 lets captains say which of their players take each entry, in the
lineup console at `/games/<id>/lineup`. A captain sees their own team; the admin
sees all four, because on the day the admin will end up doing it for whoever
hasn't.

It stays **optional**, and that is load-bearing — nothing downstream requires it:

- §8 keeps captains able to report a result either way, so an unassigned entry
  can never become a match nobody can score.
- §7.4 nudges the whole team when an entry has nobody assigned.

The console does enforce, server-side: a player must be on the team owning the
entry, an entry holds at most `entry_size` players, and nobody may hold two
entries in the same game — in beer pong that would mean playing themselves.

This is not the bench/rotation logic SPEC.md §12 rejects. It records who is *in*
an entry; nothing checks they are who actually played, and the 5th player still
subs in freely.

### The banner talks to a person, not a team

A team fields two beer pong pairs, so telling everyone "you're up" whenever
either pair is called is wrong three times out of four — and a banner that is
usually wrong is one people stop reading. `isViewersMatch()` in `lib/queue.ts`
matches on the assigned players, widening back to the whole team for a
whole-team game or an unassigned entry.

### Short entry labels

Previews and bracket cells read `T1 Kevin/Jake` — team tag plus the assigned
players' first names — falling back to `T1-A` when nobody is assigned, and to
the plain team name in a whole-team game. `lib/entries.ts`, pure and tested.

Two players in one entry sharing a first name each get a last initial
(`T1 Mike D/Mike S`), and only those two do. Bracket cells wrap instead of
truncating, and the columns are 13rem to suit real names — a clipped name is the
exact failure the short form exists to prevent.

**Placeholder-roster caveat:** every seeded name is "Player Seven" / "Captain
One", so first names all render as "Player" or "Captain". The format is right
for real names; the demo data is what makes it read badly. Loading the real
roster with `ROSTER_FILE` fixes it.

The tag comes from `teams.draft_position`, never from the stored entry label:
labels are snapshots taken at generation time, and a captain renaming the team
afterwards would leave the old name inside them.

The full labels on match cards, tables and placings work the same way —
`fullEntryLabel()` builds "Cup Checkers — B" from the team's current name and
takes only the letter from the stored label. Before that, a renamed team kept
its old name on every card until the bracket was rebuilt, which is refused once
anything has been played.

### Who can report, and who can start

`authorizeSubmission()` grants the admin, either captain in the match, and — in
a game played by part of a team — any player assigned to an entry in it. A
whole-team game stays captain-only: everyone is on one side or the other, so
widening it would let anyone score it and leave nobody accountable.

Starting a match is now open to the admin or **any** team captain, not only one
playing in it. It is not privileged in practice — only the on-deck match at a
free station can be started at all, so it cannot reorder anyone's game.

The game page decides whether to show the report form by calling
`authorizeSubmission()` itself rather than keeping a second copy of the rule.
The two had already drifted once, which reads as the app being broken.

## The queue and dashboard

The queue derives itself (SPEC.md §7.1) — nothing is stored except the one
manual override. Each station gets now playing / on deck / in the hole from the
match rows, so submitting a result advances the queue with no extra work: the
completed match drops out and newly-`READY` matches appear.

Only the match on deck can be started, and only when its station is free. §7.1
has now-playing as *the first match at each station*, so without that rule
tapping start on something further back would quietly promote it past another
team's game. To play out of order: bump it (admin only, audited), then start it.

Starting a match is open to the admin **or a captain playing in it** — §7.1 names
the admin, but the same reasoning §8 gives for distributing result submission
applies to tapping start.

`/` is the dashboard: the "you're up" banner with the station name, your next
matches across all games and days, the live queue, and a standings snapshot.

The dashboard also says what to do next while there is something: a prompt to
finish your card until it is complete, a link to the draft while it is live, and
"Your pick" for the captain on the clock. Sign out moved off it to the bottom of
`/me`, behind a confirmation — it was one tap on the most-opened page, and
getting back in means finding your link.

It runs no query it does not display. It used to open with a three-query
database health check whose failure branch could not be reached, on the page
every phone polls every ten seconds.

On the queue page, "Report result" shows only to someone who may report that
match; everyone else gets "Open game". Both land on the match, not the top of
its game. Your own side is marked per person, the same rule the banner uses.

Polling is 10s on the dashboard and queue, 5s on the draft, 15s on a game being
played and on the big screen, 30s on the standings, and refetches
immediately on `visibilitychange` — phones suspend background tabs, and §7.3
calls that the most likely real-world bug in the app. Each tick pings
`/api/pulse` first, because `router.refresh()` cannot fail visibly and a page
going quietly stale is worse than an honest "reconnecting".

## Score entry that survives a dropped request

SPEC.md §8. A submission is written to `localStorage` before it is sent, retried
with backoff while the page is open, and a "not saved yet" badge stays up until
it lands — surviving a reload, because the queue is in storage rather than in
component state.

There is one store for the whole page, not one per match card: a bracket page
renders fifteen cards, and giving each its own queue and timer would have fifteen
timers racing to send the same entries.

Retries back off 2s, 4s, 8s, 16s, then every 30s, measured from the last
attempt.

The retry is why the server treats a result it already has as a no-op rather
than an edit. A request can land while its reply is lost, and the copy in
`localStorage` goes out again when the phone wakes — an hour later, after more
matches have been played. An edit undoes the match first and undo is recursive,
so replaying an identical result as an edit wiped everything downstream of it.
Now the same result twice is saved once.

If you save again while the first save is still on its way, the queue holds the
newer answer and the reply to the old one no longer clears it. And whatever the
server said about a match — a refusal, "scores changed", "undone, along with 3
matches" — stays on that match's card until it is dismissed, even when the card
has moved to another section because of it.

Each submission also carries what the card was showing — no result yet, or a
particular winner — and is refused if that is no longer true. Either captain can
report a match, so without it the second report silently overwrote the first.

A server *rejection* stops rather than retrying — "not your match" will never
succeed on a retry, and hiding it behind a permanent badge would be worse than
saying so. Only transport failures retry. No service worker or background sync;
SPEC.md §12 rejects those, partly because Safari has never implemented
Background Sync.

## Scoring, editing and undo

Undo takes two taps. It is recursive — undoing an early bracket match clears
every later match decided by it — and the button sits next to "Change result" on
a phone held by someone who has been drinking. The confirm says which of those
two things is about to happen, since a round-robin result cascades to nothing.

Results are reported by the admin or by either captain playing in the match
(SPEC.md §8), checked server-side per match. Every completed match is editable
and every result is undoable.

Undo is recursive: clearing a result clears the downstream slots it populated,
resets those matches, and — if a downstream match already had a result of its
own — undoes that first, because it was decided by a participant about to
disappear. Editing an early result cascades the same way.

Points never exist as a stored total. `game_results` holds one row per entry per
game and the leaderboard sums it at read time, applying each game's
`entry_aggregation` (SUM or BEST) there. That is why undo needs no arithmetic
unwound — SPEC.md §2.

The leaderboard sums `points_awarded` rather than recomputing, because round
robin pays by wins and the win count is not in `game_results`. Changing a game's
`points_matrix` or `points_per_win` therefore drops its results and reopens it —
the same rule as editing a match result — so a stale total is impossible.

**Round robin scores by wins, not placement** (SPEC.md §6.3). A round robin has
no ranked finish worth paying for, so it pays `points_per_win` for every win and
nothing for a loss: beating three teams is worth three times beating one. The
standings order is still recorded as a placement, so the game can say who won it
and the 1st/2nd-place tie-breakers keep working — but placement pays nothing.
`points_matrix` is unused for that format, and the admin form asks for whichever
field the chosen format actually uses.

**The table is read off the matches that were played.** It used to be rebuilt
by re-running the pairing generator over an unordered read of the entries and
matching that to the stored matches by round and slot. Postgres moves a row
when it is updated — saving a lineup updates an entry — and after that every
regenerated pairing named two entries that had never met. The match rows
already say who played whom, so the table reads them.

**A score correction is not a re-play.** Editing only the scores writes the
numbers and nothing else. Changing the winner takes the old result back, which
is recursive: the edit form says so, and afterwards the card says how many
later matches were cleared.

**In a round robin the declared winner is the win.** The form asks who won and
treats cups as optional, so wins are counted from that tick, not by comparing
the scores — 5–5 with a winner named is a win, not a draw. The scores feed only
the differential tie-breaker, which is why a round-robin result is refused if
they contradict the winner or only one is filled in. A bracket never reads the
scores, so it does not check them.

A refused submission changes nothing: validation runs before the old result is
taken back, so an edit that is turned down leaves the existing result standing.

Global tie-breakers run in SPEC.md §6.5 order: total points, 1st places, 2nd
places, round-robin head-to-head, then an admin override that requires a reason.
Head-to-head is a mini-table within each tied group rather than a pairwise
comparison — three teams can beat each other in a cycle, and sorting on a
non-transitive comparator gives an order nobody can explain.

## The tournament engine

Four formats, all generated as pure functions before anything touches the
database (SPEC.md §6):

| Format | Shape at the event |
|---|---|
| `DOUBLE_ELIM` | Beer pong: 8 entries, 15 matches, spans all 3 days |
| `SINGLE_ELIM` | A flip cup option: 4 entries, 3 matches |
| `ROUND_ROBIN` | A flip cup option: 4 entries, 6 matches |
| `RANKED_FFA` | One heat, admin assigns placement 1..N |

The whole bracket skeleton is built up front — every winners match, every losers
match, the grand final and its reset — with all advancement pointers wired at
generation time. Reporting a result is "write the entry into the target slot";
undo is "drop the result and replay". The bracket shape is never re-derived.

Flip cup's format is a runtime choice, not a build-time one: pick it in
`/admin/games` when you configure the game, and rebuild. Changing the format of
a scheduled game tells you to re-schedule, and re-scheduling refuses if any
match already has a result.

`npm test` covers this heavily — the engine is the highest-risk code in the
project. Includes a full 8-entry run asserting final placements and an undo of a
mid-bracket match asserting downstream slots cleared and nothing else touched.

## The draft

Snake order per SPEC.md §1.1: 13 picks over 4 teams, and position 4 takes pick
13 and ends with 5 players. That is intentional and self-balancing — do not
"fix" it. Pick 13 is permanently Mister Irrelevant, enforced by a generated
column so it cannot be edited away and clears itself if the pick is undone.

There is no clock, no auto-pick, and no draft-order randomizer (SPEC.md §12).

**Setting the pick order.** SPEC.md §5.1 has the admin enter it, and it is
decided offline. On the draft page, before the draft starts, the admin arranges
the four teams with up/down buttons; each row shows the picks that position
gets. It locks the moment the draft starts or a pick is made.

It was only settable in `scripts/seed-data.ts`, and a re-seed to change it
wipes every card and photo and re-issues every link.

Re-ordering four teams over the positions 1–4 is a permutation, so every step
of it repeats a position, and the check constraint leaves no spare value to
park one on. The uniqueness of `draft_position` is therefore a `DEFERRABLE`
constraint, checked once at commit — **migration `0007`**, which has to be
applied to the live database (`npm run db:migrate` with the direct URL) before
the editor will save. Until it is, saving says so rather than failing. Drizzle
cannot express `DEFERRABLE`, so the clause is hand-written in the migration and
a schema test checks it has not been regenerated away.

Once the draft is complete the draft page is the rosters-and-order view: each
team with its picks numbered, and the full pick history from #13 back to #1.
The Mister Irrelevant label appears on the roster row, in the pick history, and
on the profile card — SPEC.md §1.1 requires the first and last of those.

Every mutation takes a row lock on `event_state` first, so two captains tapping
DRAFT at the same instant cannot both claim the same pick number. Claiming a
player is a conditional UPDATE, so the database decides whether they were still
available, not a prior read.

The board polls from the moment it is open, not only once the draft is live —
otherwise everyone who opened it early sat on "not started" until they reloaded.
The captain on the clock gets a "Your pick" panel, the pool sits above the
rosters while there are picks to make, and a pick takes two taps: the second
names the player, the team and the pick number, because a captain cannot undo
their own pick.

A pick is also tied to the pick number the board was showing. The form only
names a player and the server decides which team gets them, so a tap on a board
that had moved on used to draft that player for whoever was on the clock *now*.
It is refused instead, with the pick it has moved on to.

`lib/draft.ts` holds the order maths and the pick authorization as pure
functions, so both are unit tested rather than only reachable through a request.
`app/draft/actions.ts` re-checks every rule server-side — SPEC.md §5.2 is
explicit that the UI is not the control.

## Extras

Added after the build for the fun of it — SPEC.md §17. None of them changes how
a result is scored.

### Records, and scouting report vs reality

Each player's win-loss record is worked out from the finished matches every
time a page asks, so an undone result takes its win back. A result goes to the
players named in the entry; in a whole-team game, to everyone on the team; and
to nobody when a team fields several entries and no lineup was set
(`lib/records.ts`).

A player's card shows the record next to the average of the ratings they gave
themselves, and from three matches on calls it **Oversold**, **Sandbagger** or
**As advertised**. Team pages show each player's record on the roster.

Results belong to an entry, and an entry's players are whoever is in its
lineup now — change a lineup mid-bracket and that entry's earlier results move
with it.

It reads the ratings and feeds nothing — they still never touch scoring,
seeding or matchmaking.

### Latest results

The dashboard shows the five newest results — who beat whom, at what, how long
ago — each linking to its match. It is read from the match rows on every poll
(`lib/feed.ts`), so there is nothing to keep in step and an undone result just
stops being listed.

### Points still on the table

Under the leaderboard: the most one team can still win from the games that have
not been scored, game by game, and how many points each team is behind the
leader. It is a ceiling, worked out in `lib/points-remaining.ts` and checked
against the real round-robin schedule. It never says a team is out — more games
can be added at any time.

### Announcements

On `/admin`, type one short message and **Post**. It shows on every dashboard,
the queue and the big screen within ten seconds — the pages are already
polling, so nothing is pushed. **Replace** swaps it, **Take it down** removes
it and leaves the words in the box in case you want them back.

Plain text only, 280 characters, four lines. It lives on the `event_state` row
(migration `0008`), every change is in the audit log, and a roster reset clears
it.

### The big screen

`/tv` — linked from the standings and from `/admin` — is the scoreboard for a
television or a propped-up tablet: standings in huge type, what is on and next
at each station, the latest results and the announcement. Sign the device in
with any link or code first; then leave it. It refreshes itself every 15
seconds, hides the bottom nav, and asks the browser to keep the screen awake
(where the browser will not, turn off auto-lock on the device instead).

### Awards night

`/awards` is the podium and a set of awards worked out from the real results:
MVP, steal and bust of the draft, how Mister Irrelevant got on, the most
oversold card and the biggest sandbagger, the biggest blowout and the closest
call. The rules are in SPEC.md §17.6 and `lib/awards.ts`, ties included.

Nobody but the admin can see it until the admin taps **Reveal to everyone** —
before that the page says "not yet" and loads no results. Read them out, tap,
and every phone gets them; **Hide the awards again** takes them back. Nothing
is stored but that switch (migration `0009`), so fixing a result fixes the
awards.

### "The pick is in"

During the draft, every open board announces each new pick full screen — photo,
name, team colour, pick number — within the five-second poll. Tap anywhere or
wait seven seconds. It never replays picks made before the board was opened,
skips an undo, and gives the last pick its Mister Irrelevant moment.

### The shared album

`/album`, linked from the dashboard: anyone signed in can add photos, with an
optional caption, and everyone sees them newest first. Tap a photo for the full
size.

- **Twelve photos each**, and a photo is shrunk in the browser to 1280px and
  under 600 KB before it is sent. The server enforces both regardless
  (`lib/album.ts`).
- **Take down** hides a photo; nothing is deleted. You can put your own back.
  If the admin takes one down, only the admin can put it back. A photo that is
  down is gone from the album and cannot be fetched by anyone who had not
  already seen it — but a phone that already loaded it keeps its cached copy.
  Take a photo down quickly if it matters.
- Photos you have taken down still count toward your twelve.

They are stored in Postgres with the profile photos (migration `0010`), so the
backup contains them and grows with them: a full album is tens of megabytes.

### Side contests

Best costume, best team name, a relay somebody invented on Saturday: add it in
`/admin/games` as a **free-for-all** with a small points matrix, schedule it,
and record the order the four teams finished in. Nothing new to learn.

## Images

Player photos and team logos live in Postgres as `bytea` and are served from
`/api/images/<id>` with immutable caching. No object storage, no filesystem
writes — SPEC.md §9.3 has the measurements behind that choice.

The browser resizes to 800px on a canvas before uploading, so a phone sends
~150KB instead of ~7MB and EXIF (including GPS) never reaches the database. PNG
sources stay PNG so a logo keeps its transparency; everything else becomes JPEG.

The server validates rather than re-encodes: magic bytes must match the format,
dimensions come from the image header, and the 5MB / 2000px caps are enforced
there. `experimental.serverActions.bodySizeLimit` is raised to 6mb in
`next.config.js` because the 1MB default would reject a legitimate upload as a
413 before any of that runs.

## Hosting: Cloudflare Workers

The host, per SPEC.md §15.4; §16 is the spec, including the rules application
code has to respect (§16.3). It started as a demo and was promoted because it
held up. The `Dockerfile` remains the full local run and the fallback, so code
has to keep working on both.

Three pieces, only one of them Cloudflare's:

1. **Workers** runs the app, built by `@opennextjs/cloudflare`.
2. **A Postgres somewhere else** — Workers has no database.
3. **Migrations and seeding run from your laptop** against that database. No
   change to anything in `scripts/`.

### Hostname

`https://kflessgames.kevin-flessa.com`, and only that. The default
`*.workers.dev` hostname is disabled (`"workers_dev": false` in
`wrangler.jsonc`), because the session cookie is **host-only** — no `domain`
attribute, which is the right default, since scoping it to `.kevin-flessa.com`
would hand it to every other subdomain of a personal domain — and a second
hostname meant a second place to redeem a link and be signed in nowhere useful.

`/admin` builds join links from the request's own `Host`, so copy them while
browsing the real hostname. Verified: the page served with
`X-Forwarded-Host: kflessgames.kevin-flessa.com` emits
`https://kflessgames.kevin-flessa.com/join/<token>`.

The custom domain is configured in the Cloudflare dashboard, not in
`wrangler.jsonc`. `wrangler deploy` leaves it alone.

### Prerequisites

- Node **22+** locally. Wrangler refuses to run on Node 20.
- A Cloudflare account (`npx wrangler login`).
- A Postgres with a **pooling** endpoint. On Neon that is the `-pooler` host.
  This is required, not a preference: see below.

### Deploy

```bash
nvm use 22
npx wrangler login
```

Push the three secrets. Generate **fresh** ones — do not reuse `.env`, which is
for a database on your laptop:

```bash
npx wrangler secret put DATABASE_URL
npx wrangler secret put SESSION_SECRET
npx wrangler secret put ADMIN_CREDENTIAL
```

Migrate and seed the remote database from your machine, then deploy:

```bash
DATABASE_URL='<direct, non-pooling url>' npm run db:migrate
DATABASE_URL='<direct, non-pooling url>' npm run db:demo
DATABASE_URL='<direct, non-pooling url>' npm run db:dry-run
npm run cf:deploy
```

Use the **direct** (non-pooling) URL for migrations, seeding and backups, and
the **pooling** URL for the Worker secret. A deploy that adds no migration is
just `npm run cf:deploy`.

`npm run db:migrate` is safe to run every time — it applies only what the
database has not had yet. Run it before every deploy that follows a `git pull`:
one command applies whatever is new (`0007` the pick-order constraint, `0008`
the announcement, `0009` the awards switch, `0010` the album, and anything
after).

### Getting in as admin once it is deployed

There is no admin PIN to look up. ADMIN comes from `players.is_admin`, so the
admin's **own magic link is their admin access** — and `/admin` then lists
everyone else's links and 6-digit codes.

To read the admin's link and code out of the deployed database. Put the URL
inline; the compose Postgres container is only being borrowed for its `psql`:

```bash
docker compose exec -T db psql '<direct url>' -tAc "select p.full_name||'  link=/join/'||c.token||'  code='||c.join_code from credentials c join players p on p.id=c.player_id where p.is_admin and c.revoked_at is null"
```

Do **not** write this as `DATABASE_URL='<url>' ... psql "$DATABASE_URL"`. The
shell expands `$DATABASE_URL` before the prefix assignment takes effect, so that
form silently queries whatever the variable already held — usually your local
database — and hands you a token that does not work on the deployed site.

`ADMIN_CREDENTIAL` is a different thing and is **not discoverable**: you choose
it, Cloudflare stores it write-only (`wrangler secret list` shows names, not
values), and `elevateToAdmin()` requires you to be signed in already, so it is
break-glass for a device that does not know it is the admin — not a login. If
you forget it, overwrite it with `npx wrangler secret put ADMIN_CREDENTIAL`.

To try it locally in `workerd` first, copy `.dev.vars.example` to `.dev.vars`
and run `npm run cf:preview`.

### What friends can see without signing in

Nothing. SPEC.md §3.4 was reversed: the bare URL now lands on the join screen,
and the roster, standings, brackets and photos are all behind a credential.

So **sending the URL alone shows a stranger nothing**, which is the point — but
it also means a demo needs a real credential. Give someone their own magic link
from `/admin`, or their 6-digit code. Be deliberate about it: a link signs that
person in *as* that player, with their captain or admin powers.

### One handle per request

On Workers every `getDb()` is a connection — a handshake before its first
query, held open afterwards — and an invocation may only have six open at once
([Cloudflare's limits](https://developers.cloudflare.com/workers/platform/limits/)).
So a page or an action calls `getDb()` once and passes the handle to what it
calls: `loadQueueMatches(db)`, `loadScoringData(db)`, `recordAudit(…, db)`, the
upload helpers. The dashboard, which every phone polls, went from six
connections a request to two.

Never await something that uses the handle from inside that handle's own
transaction callback. With the Worker's single connection that is a deadlock,
and it will not show up on the container path, where the pool holds ten.

### Why the pooling endpoint is mandatory

Workers gives every request its own I/O context, and a socket opened for one
request may not be used by the next. A module-level `pg.Pool` that survives
between requests fails with "Cannot perform I/O on behalf of a different
request", so on Workers `lib/db/index.ts` builds a fresh single-connection pool
per `getDb()`. Connection reuse has to happen on the Postgres side instead.

Transaction-mode pooling is safe here: the only two row locks in the app
(`app/draft/actions.ts`, `lib/engine/submit.ts`) are both taken inside a
transaction, so they stay on one server connection for their whole life. That
was verified in `workerd`, not assumed — an admin undo of the beer pong grand
final committed correctly through a `select … for update`, cascading
`game_results` from 8 to 0 and reopening the game.

Hyperdrive is deliberately not used: its query cache defaults to a 60-second
TTL, and this app polls every 5–10 seconds and derives standings and the queue
at read time, so it would serve stale data. No R2 either — SPEC.md §12 rejects
it, and with every route `force-dynamic` there is nothing to cache.

### Costs and limits

The Worker bundles to **1.80 MB gzipped**, inside the 3 MB Workers Free limit.
Check it again after adding a dependency. The upload prints it; to see it
without deploying:

```bash
npm run cf:build
```

```bash
npx wrangler deploy --dry-run --outdir /tmp/kfless-worker
```

and read the "Total Upload … gzip" line.

Workers also meters **CPU time per request**, and the budget depends on the
plan — small on Free (on the order of 10 ms), generous on the paid plan. I/O
waits do not count; rendering does. Observability is on in `wrangler.jsonc`, so
the Cloudflare dashboard shows CPU time per request: confirm the plan and look
at the numbers for the dashboard and queue pages with the dry-run data loaded,
before 17 phones start polling every 10 seconds.

The Free plan also allows **100,000 requests a day**, and polling is what spends
them. Each poll is two requests (the pulse, then the refresh), so a phone with
the dashboard open costs 12 a minute — about 720 an hour. Seventeen phones for
an hour each is roughly 12,000, and the cap works out to about 140 phone-hours
a day. Past it, every request fails with error 1027 until midnight UTC. The
poller stops while its tab is hidden, so a laptop left on a background tab does
not count against it.

Both limits — 10 ms of CPU per request, 100,000 requests a day — are the Free
plan's ([Cloudflare's limits page](https://developers.cloudflare.com/workers/platform/limits/)).
The paid plan lifts both. For one weekend with no second chance, that is the
cheap way to stop thinking about either.

The Postgres provider is the part likely to have a free-tier expiry — check
before the event.

## Docker image targets

`Dockerfile` has two published targets:

- `runner` — the app image. Next standalone output, no dev dependencies.
- `migrator` — applies `drizzle/` migrations and exits. Not the app.

```bash
docker build --target runner -t kfless-games .
```

## Constraints that must not be broken

Full list in SPEC.md §10.2 and CLAUDE.md. The short version:

- `output: 'standalone'` stays set in `next.config.js`.
- No local filesystem writes. Images are stored in Postgres as `bytea` and
  served from `/api/images/<id>`.
- No in-memory state across requests. All state lives in Postgres.
- No background workers, cron, or WebSockets. Liveness comes from client polling.
- Points are derived from results at read time, never stored and incremented.
- All auth goes through `identify()` in `lib/auth.ts`. No route handler or
  component reads a token, code, or cookie directly.
- Authorization is checked on the server in every action. A hidden or disabled
  button is not a control.
