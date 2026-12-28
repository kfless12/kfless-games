# SPEC.md — kfless games

Mobile-first web app to run a 3-day beer Olympics: 17 players, 4 teams, an online snake draft, and a multi-format tournament engine with a live "up next" queue.

This document is the source of truth. Where it conflicts with a suggestion from a coding assistant, this document wins. Anything not specified here should be raised as a question rather than invented.

---

## 1. Hard facts

These are settled. Do not build configurability around them beyond what is stated.

| Fact | Value |
|---|---|
| Players | Exactly 17 |
| Teams | Exactly 4 |
| Captains | 4 (one per team, included in the 17) |
| Draftable players | 13 (17 minus 4 captains) |
| Resulting rosters | 3 teams of 4, 1 team of 5 |
| Event length | 3 days |
| Drop-out risk | None — deposits collected |
| Native app | No |
| SMS | No |

Team counts and player counts should be read from the database, not hardcoded, but the app does not need to gracefully handle 9 teams or 60 players. Correctness at 4/17 is what matters.

### 1.1 Roster math

13 draft picks across 4 captains in snake order:

```
Round 1  picks  1– 4   order 1 → 4
Round 2  picks  5– 8   order 4 → 1
Round 3  picks  9–12   order 1 → 4
Round 4  pick  13      order 4 → 1  (only one pick occurs)
```

Pick 13 therefore belongs to the captain who picked 4th in round one, and that team ends with 5 players. This is intentional and self-balancing — do not "fix" it.

The player taken with pick 13 is permanently labeled **Mister Irrelevant** (after the NFL draft's final pick). This label is assigned automatically when the draft completes, is displayed on their profile card and roster row, and cannot be edited away.

---

## 2. Guiding principles

- **Outdoor legibility.** High contrast, large tap targets, large type. See §11 for the dark-mode decision.
- **Nothing to remember.** No passwords, no account creation, no email verification loops.
- **Derived, never mutated.** Standings, points, and rankings are always computed from match results at read time. Never store an incrementing `total_points` column that gets `+=`'d. This single rule is what makes undo work.
- **Everything is editable.** Assume every score will be entered wrong at least once by someone holding a drink.
- **Stateless app process.** See §10.

---

## 3. Authentication — DECIDED: per-person magic links with backup codes

### 3.1 The constraint

Build all auth behind a single module (`lib/auth.ts`) exposing exactly this interface, so the strategy can be swapped without touching feature code:

```
identify(request) -> { personId, teamId, role } | null
issueCredential(personId) -> string        // link or PIN
revokeCredential(personId) -> void
```

Every route handler and every server component asks `identify()` and nothing else. No feature code reads a PIN or a token directly.

### 3.2 Chosen strategy: per-person magic links

Given that all 17 emails are already in hand, this is the better option and the one being built:

- Each person gets a permanent, unguessable URL: `/join/<32-byte-random-token>`.
- Hitting that URL sets a signed, httpOnly cookie valid for **90 days** and redirects to the dashboard. One tap, forever.
- Tokens do **not** expire before the event ends. This is a party app; a "your link has expired" screen on Saturday night is a failure.
- **No email service is required.** The admin page lists all 17 people with a copy-link button and a "copy all as mailto" helper. Send them once, manually, from your own inbox. Adding Resend or SES later is optional, not a prerequisite.

  Each person's row also has an **Email** button: a `mailto:` link that opens
  the admin's own mail app with that person's link and backup code already
  written. Still sent by hand from the admin's inbox — it just replaces
  seventeen copy-and-pastes with seventeen taps.
- Every person is individually identified, which means the audit log (§8) and the draft history are meaningful for free.

**Fallback for the day-of:** the admin page also shows a per-person 6-digit code. If someone can't find their email while standing in the yard, they enter the code at `/join` and get the same cookie. Codes are stored in plaintext deliberately so the admin can read them aloud — the threat model here is a friend being annoying, not an attacker.

### 3.4 Required regardless of strategy

- Rate limit credential submission: 5 attempts per IP, then exponential backoff. This matters more than credential length.

  "Per IP" means the address the host itself saw, never one the request
  claims. On Cloudflare (§16) that is `CF-Connecting-IP`, which a visitor
  cannot set. The first entry of `X-Forwarded-For` they can: Cloudflare appends
  the real address to whatever the request already carried, and counting
  failures against that first entry let anyone start a fresh count with every
  guess — no limit at all on a 6-digit code. An IPv6 address is counted as its
  /64, because one connection is handed a whole /64 to choose addresses from.
  `attemptAddress()` in `lib/rate-limit.ts` decides, and is tested.

  Revoking or re-issuing a credential stops the link and the code. It does not
  end a session that already exists: the cookie is signed, not looked up, so a
  device that used the old link keeps its 90 days. The admin console says so
  when it revokes. Ending every session is a new `SESSION_SECRET`, after which
  everyone taps their link once more.
- Never place a token, PIN, or code in a URL query string — only in a path segment (magic link) or a POST body. Query strings end up in logs, browser history, and screenshots.
- Roles: `ADMIN`, `CAPTAIN`, `PLAYER`. **Anyone with no cookie sees the join screen and nothing else.**

  Reversed. This previously read "anyone with no cookie is `PUBLIC` and gets
  read-only access to everything except the admin console and the draft-pick
  action", which was wrong for what the app actually holds: 17 real people's
  photographs, full names, home towns, colleges, and a scouting report each
  wrote about themselves. The app is reachable at a guessable URL on the public
  internet, and none of those people agreed to publish any of it. There is no
  benefit on the other side of the trade — the audience is exactly the 17
  guests, and every one of them has a link.

  `PUBLIC` is therefore no longer a role with read access; it is the state of
  not being signed in, and its only route is `/join`. Concretely:

  - Every page but `/join` requires a credential and redirects there without
    one. That includes the standings and the brackets, which carry team and
    player names.
  - `/api/images/<id>` requires one too, and answers `404` without — the ids are
    visible in page source, so an open image route would undo the gate on every
    page that shows a face. Its responses are `private` and `Vary: Cookie`, so
    the CDN in front of the app cannot hold a copy and serve it onward.
  - `/api/health` and `/api/pulse` stay open: the first is a liveness probe a
    host calls before any cookie exists and reports counts rather than names,
    the second returns the string `ok` and touches no database.
  - `/join/<token>` stays open by definition — it is how someone stops being
    anonymous.

  The gate is per-page rather than middleware, for two reasons: the cookie is
  signed with `node:crypto`, which the edge runtime does not provide, and a
  middleware that merely checks a cookie is *present* is satisfied by
  `kfless_session=anything`. The real check runs where the data is read. Because
  a per-page gate can be forgotten, `lib/route-guard.test.ts` walks the route
  tree and fails on any page or handler that is neither gated nor on an
  explicit, reasoned public list.

---

## 4. Data model

Postgres via Drizzle. Names below are indicative; keep them or improve them consistently.

### 4.1 `players`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | |
| `full_name` | text | |
| `nickname` | text null | |
| `email` | text | used for credential delivery |
| `team_id` | uuid null fk | null until drafted |
| `is_captain` | bool | |
| `draft_pick_number` | int null | 1–13; null for captains |
| `is_mister_irrelevant` | bool | derived: `draft_pick_number = 13` |
| `photo_url` | text null | see §9 |
| `profile_complete` | bool | |

Biographical, all nullable, all self-entered:
`height`, `weight`, `hometown`, `college`, `preferred_beverage`, `signature_celebration`, `walkout_song`, `scouting_report` (free text, written by the player about themselves).

Scouting ratings, integers 1–100, all nullable, all self-entered:
`beer_pong`, `chugging`, `flip_cup`, `endurance`, `clutch`, `trash_talk`, `hand_eye`, `recovery`.

Plus `personal_record_beers` (int null).

These stats are decorative. **They must not feed into any scoring, seeding, or matchmaking logic.** They exist to make draft cards fun.

### 4.2 `teams`

`id`, `name` (editable by captain), `logo_url` (nullable, editable by captain), `color_hex`, `motto`, `captain_id`, `draft_position` (1–4, set manually by admin).

No points column. Points are always computed.

### 4.3 `games`

| Column | Notes |
|---|---|
| `id` | |
| `name` | e.g. "Beer Pong" |
| `rules` | markdown text |
| `format` | `DOUBLE_ELIM` \| `SINGLE_ELIM` \| `ROUND_ROBIN` \| `RANKED_FFA` |
| `entries_per_team` | int, default 1. Beer pong = 2. |
| `entry_size` | int null — players per entry, informational only (beer pong = 2) |
| `points_matrix` | jsonb, placement → points, e.g. `{"1":100,"2":70,"3":50,"4":30}`. Used by every format except `ROUND_ROBIN`. |
| `points_per_win` | int null — points earned per win. Used **only** by `ROUND_ROBIN`, which scores by wins rather than by placement. See §6.3. |
| `entry_aggregation` | `SUM` \| `BEST` — how multiple entries from one team combine. Default `SUM`. |
| `scheduled_day` | int 1–3, nullable |
| `sort_order` | int |
| `station` | text null, e.g. "Pong Table — Patio" |
| `status` | `DRAFT` \| `SCHEDULED` \| `ACTIVE` \| `COMPLETE` |
| `spans_multiple_days` | bool — beer pong is `true` |

Admin can create, edit, reorder, and delete games at any time. Deleting a game with recorded results requires a confirmation and is logged.

### 4.4 `entries`

The unit that actually competes. **This table was missing from the previous spec and is the most important structural fix.**

`id`, `game_id`, `team_id`, `label` (e.g. "Team 3 — Pair A"), `seed` (int null), `player_ids` (uuid array, nullable).

- A `ROUND_ROBIN` or `RANKED_FFA` game where the whole team plays generates 1 entry per team (4 entries).
- Beer pong generates 2 entries per team (8 entries).
- Entries are generated when the admin sets a game to `SCHEDULED`.
- Captains may optionally assign which of their players fill each entry. Not required.
- `label` is a snapshot written when the entries are generated. It is **not**
  what gets displayed: a captain can rename the team afterwards (§9.2), so every
  screen builds the entry's name from the team's current name and takes only the
  entry letter ("A", "B") from the stored label.

Assignment happens in the lineup console at `/games/<id>/lineup` — a captain
sees their own team, the admin sees all four. It stays **optional** and nothing
downstream depends on it: §8 keeps captains able to report either way, and §7.4
falls back to nudging the whole team. Rules the console does enforce, on the
server: a player must be on the team that owns the entry, an entry holds at most
`entry_size` players, and nobody may hold two entries in the same game — in beer
pong that would mean playing themselves.

The console is only offered for a game where a team fields more than one entry.
In a whole-team game nothing reads a lineup — the whole team is nudged (§7.4),
only captains report (§8), and the label is the team name — so there is nothing
to set.

This is not the bench/rotation logic §12 rejects. It records who is *in* an
entry; nothing checks that they are the ones who actually played, and the 5th
player still subs in freely.

### 4.5 `matches`

`id`, `game_id`, `round` (int), `bracket` (`WINNERS` | `LOSERS` | `GRAND_FINAL` | `RR` | `HEAT`), `slot` (int, position within round), `status` (`PENDING` | `READY` | `IN_PROGRESS` | `COMPLETE`), `station` (text null), `queue_position` (int null), `completed_at`.

Advancement pointers, for brackets only:
`winner_to_match_id`, `winner_to_slot`, `loser_to_match_id`, `loser_to_slot`.

`station` is copied from the game when the matches are generated, and it is what
the queue groups by. A station belongs to a game (§7.1: "the games assigned to
it"), so **editing a game's station moves all of its matches with it**. It used
to change the label on the game and nothing else: the queue kept the old table,
and rebuilding the bracket is refused once anything has been played — so "it is
raining, beer pong is in the garage now" could not be done at all.

### 4.6 `match_participants`

`id`, `match_id`, `entry_id` (nullable — empty bracket slots), `slot` (int), `score` (int null), `rank` (int null), `is_winner` (bool null).

Using a participants table rather than `participant_a` / `participant_b` is deliberate: it lets a 2-player bracket match and a 4-entry FFA heat share one code path.

### 4.7 `game_results`

Final placement per entry per game. Written when a game is marked `COMPLETE`.

`id`, `game_id`, `entry_id`, `placement` (int), `points_awarded` (int).

This is the only input to the leaderboard.

### 4.8 `audit_log`

`id`, `timestamp`, `actor_person_id`, `actor_role`, `action` (text), `target_type`, `target_id`, `before` (jsonb), `after` (jsonb).

Log every score submission, score edit, undo, draft pick, draft undo, game create/delete, and team name/logo change. Viewable by admin.

### 4.9 `images`

Player photos and team logos, stored as bytes in Postgres. See §9.3 for why.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | appears in the URL |
| `mime_type` | text | `image/jpeg`, `image/png`, or `image/webp` |
| `bytes` | bytea | the image itself |
| `byte_size` | int | |
| `width` | int | |
| `height` | int | |
| `uploaded_by` | uuid null fk | who uploaded it |
| `created_at` | timestamptz | |

Bytes live in their own table so that listing players never drags image data
along with it.

`players.photo_url` and `teams.logo_url` are unchanged and hold
`/api/images/<id>`. Keeping the indirection means the storage decision is
confined to the upload handler.

Replacing an image inserts a new row with a new `id`, so the URL changes. That
is what makes the aggressive caching in §9.3 safe.

---

## 5. The draft

### 5.1 Setup

Admin manually enters the pick order (1–4) for the four captains. **Do not build a randomizer.** The order is decided offline.

It is entered on the draft page, where the admin arranges the four teams by
hand; each row shows the picks that position gets, so who takes pick 13 and the
fifth player is visible before saving. It can change only while the draft is
`NOT_STARTED` with no picks on the board — snake order is derived from
`draft_position` on every read, so moving it mid-draft would re-deal every pick
already made to a different team's turn.

Until this existed the order lived only in `scripts/seed-data.ts`, and changing
it meant re-seeding, which wipes every card and photo and re-issues every link.
The order is usually settled after people have filled those in.

Re-ordering is a permutation over the same four values, so the uniqueness of
`draft_position` is a **deferrable** constraint, checked once at commit
(migration 0007). Drizzle has no syntax for that, so the clause is hand-written
in the migration and `lib/db/schema.test.ts` checks it is still there.

Admin sets draft status: `NOT_STARTED` → `LIVE` → `COMPLETE`.

### 5.2 Mechanics

- Snake order per §1.1, computed from `draft_position` and the number of remaining picks.
- **Exactly one captain can pick at a time.** All other captains see a read-only board with "waiting on <name>".
- **No clock.** No timers, no auto-pick, no forfeit.
- The picking captain's device shows an enabled `DRAFT` button on each available player card; everyone else's is disabled.
- Server-side enforcement is mandatory: reject any pick where the submitting person is not the current picker, or where the player is already drafted. Do not rely on the UI to prevent this.
- The draft page polls every 5 seconds while `LIVE` (faster than the event-day 10s, since people are staring at it).

  It also polls **before** the draft starts, from the moment the page is open.
  Polling only once `LIVE` meant everyone who opened the board early sat on "not
  started" until they reloaded by hand, with the draft already under way. A
  completed draft is the one state that does not change, so it does not poll.
  The draft uses the same poller as the queue, so it also gets §7.3's
  reconnecting state — a captain who has dropped off the wifi must not go on
  reading "waiting on someone else".
- **A pick takes two taps.** The pool is a long list with a button on every
  card, and a captain cannot undo their own pick — only the admin can (§5.4).
  The second tap names the player, the team and the pick number.
- **A pick is tied to the pick number the board was showing.** The form names
  only a player; the server decides which team gets them. So a tap on a board
  that has moved on is refused, not applied to whoever is on the clock now.
  Without this the admin picking on behalf of one team a second after that team
  picked for itself hands the player to the next team, and a captain with
  back-to-back snake picks can spend the second on a button drawn for the first.

### 5.3 Draft board UI

- **On the clock:** current captain, pick number, round. The picking captain's
  own device says "Your pick" in the style reserved for things that must not be
  missed — "On the clock: Team Two" is easy to read as somebody else's turn.
- **Up next:** the following 3 picks.
- **Player pool:** searchable/sortable cards showing photo, name, nickname, and scouting ratings.
- **Pick history:** reverse-chronological, with who picked whom and when.
- **Team panels:** the 4 rosters filling up live.
- **Order on the page:** while there are picks to make, the pool sits above the
  team panels — it is what the captain on the clock has to act on. Once the
  draft is complete the pool is empty for the rest of the weekend, so it is not
  shown and the rosters lead.
- **Every player name is a link to their card** (§9.4), from the pool, the
  rosters and the pick history alike. The pool is empty from the last pick
  onward, so without this the scouting cards become unreachable for the rest of
  the weekend — which is most of it.

### 5.4 Admin controls

- Pick on behalf of any captain.
- **Undo last pick** — removes the pick, clears `draft_pick_number`, returns the player to the pool, rewinds the turn. Logged.
- Pause / resume the draft.

On transition to `COMPLETE`, set `is_mister_irrelevant` on pick 13.

---

## 6. Tournament engine

Four formats. Each is a generator plus a result handler.

### 6.1 `DOUBLE_ELIM`

The hardest piece. Build it carefully; beer pong runs across all three days.

**Generation.** Given N entries (beer pong: 8), pre-generate the *entire* bracket skeleton up front — every winners match, every losers match, the grand final, and a grand-final reset match. Matches start with null participants and `status = PENDING`. Wire every `winner_to_match_id` / `loser_to_match_id` pointer at generation time.

This is the key design choice. Because the graph is fully built in advance, reporting a result is just "write the participant into the target slot," and undo is just "clear the target slots." No re-derivation of bracket shape ever happens.

**Seeding.** With 8 entries from 4 teams, **two entries from the same team must not meet in round 1.** Seed so that Team A's two entries land in opposite halves of the bracket. Same-team matchups later are fine and encouraged.

**Byes.** If N is not a power of two, top seeds receive round-1 byes. A bye auto-completes: the entry advances immediately and no match appears in the queue. (Not needed at 8, but flip cup may land here.)

**Grand final reset.** If the losers-bracket entry wins the grand final, the reset match activates. Do not skip this.

**Match readiness.** A match becomes `READY` when all its participant slots are filled. Only `READY` matches enter the queue.

**Placement.** Final placements derive from elimination order: last remaining = 1st, grand final loser = 2nd, and so on down through the losers bracket.

### 6.2 `SINGLE_ELIM`

The winners bracket of §6.1 with the loser routing removed. Same pre-generated
skeleton, same pointers, same bye handling, same readiness rule — a loser is
simply eliminated rather than dropped into a losers bracket, and there is no
grand final reset.

Added so that flip cup's format can be chosen in the admin console at
configuration time rather than in code (§15.2).

**Placement.** Derived from the round in which an entry was eliminated: the
winner is 1st, the final's loser is 2nd, then the semi-final losers, and so on.
Entries eliminated in the same round are ordered by seed, so placements are a
unique 1..N and every rung of `points_matrix` stays meaningful. SPEC.md does not
otherwise say how to rank co-eliminated entries; this is the rule.

### 6.3 `ROUND_ROBIN`

- Every entry plays every other entry once. With 4 entries: 6 matches.
- Standings table: Wins, Losses, Cup/Point Differential.
- Tie-breakers in order: (1) head-to-head record, (2) differential, (3) coin flip
  prompt shown to the admin. Head-to-head is a mini-table of wins among the
  entries tied on wins, not a pairwise comparison — pairwise is not transitive,
  and three entries can beat each other in a cycle.
- **A win belongs to whoever was reported as the winner**, not to whoever has
  the higher score. The result form asks who won and treats scores as optional,
  so the winner is the fact and the scores feed only the differential. Counting
  wins from the scores paid the wrong team whenever someone typed 5–5, or the
  cups the wrong way round, while the match card still ticked the real winner.
- Because the differential is a tie-breaker, a round-robin result is refused if
  its scores contradict its winner — the winner on the lower score — or if only
  one of the two is filled in (a blank would count as zero). Level scores with a
  winner named are accepted. Brackets do not check scores; they only display
  them.
- **The table is computed from the match rows** — who is in each stored match —
  and never by regenerating the pairings. It used to re-run the generator over
  an unordered read of the entries and match the output to the stored matches
  by round and slot, which is only right while the entries come back in the
  order they were generated in. Any update to an entry row moves it (saving a
  lineup is one), and after that every regenerated pairing named two entries
  that had not played each other: a 3–0, 2–1, 1–2, 0–3 round robin paid
  50, 50, 0, 0.
- Placement = standings order. It is recorded so a round robin can say who won
  it, and so §6.5's 1st- and 2nd-place tie-breakers keep working across formats.
- **Points do not come from placement.** A round robin pays `points_per_win` for
  every win and nothing for a loss, so an entry's points are
  `wins × points_per_win`. There is no 1st/2nd/3rd prize in a round robin;
  beating three teams is worth three times beating one.
- `points_matrix` is unused for this format. `points_per_win` must be set before
  the game can be marked complete.

### 6.4 `RANKED_FFA`

- All entries compete simultaneously. One heat by default; the model supports multiple heats but V1 UI need only handle one.
- Admin assigns placement 1..N via a drag-to-reorder list.
- Optional `raw_score` per entry (a time, a count) shown alongside but not used for ordering.
- Only the admin records the order, but **everyone sees the heat**: who is in
  it before it runs, and the finishing order once it is recorded. A guest's view
  of a free-for-all was otherwise an empty page until the game was scored.

### 6.5 Scoring

When a game is marked `COMPLETE`:

1. Compute placement per entry.
2. Work out the points per entry:
   - `ROUND_ROBIN` — `wins × points_per_win` (§6.3).
   - every other format — `points_matrix[placement]`.
3. Write one `game_results` row per entry, carrying both the placement and the
   points.
4. For teams with multiple entries, apply `entry_aggregation` at read time — do
   not pre-aggregate into a stored column.

`game_results.points_awarded` is what the leaderboard sums, per §4.7. It is
written once when the game is marked complete, so changing a game's
`points_matrix` or `points_per_win` afterwards drops its results and reopens it —
the same rule as editing a match result (§8). Nothing recomputes points behind
the admin's back.

**There is no format-based weighting.** A game is worth whatever the admin
configures it to be worth: a bigger `points_matrix`, or a bigger
`points_per_win`. The app never multiplies a game's value because of its format.

Round robin scores by wins rather than by placement because a round robin has no
ranked finish worth paying for — every entry plays every other, so wins already
measure the whole thing. That is a difference in how points are *earned*, not a
weighting applied on top.

**Global tie-breakers**, in order: (1) total points, (2) number of 1st-place finishes, (3) number of 2nd-place finishes, (4) head-to-head in round-robin games, (5) admin manual override with a required reason string.

---

## 7. The queue

The reason the app exists. Beer pong alone will produce ~14 matches spread over three days, interleaved with everything else.

### 7.1 Auto-advancing queue

**The admin must not have to drag matches around for three days.** The queue derives itself:

- Each station has an ordered list of `READY` matches for the games assigned to it, ordered by `round` then `slot`.
- `NOW_PLAYING` = the first match at each station, once the admin taps "start."
- `ON_DECK` = the next `READY` match at that station.
- `IN THE HOLE` = the one after that.
- When a result is submitted, the match goes `COMPLETE`, downstream slots populate, newly-`READY` matches appear, and the queue advances automatically.

Admin retains a manual override to bump any match to the front of a station's queue.

**Starting a match** is open to the admin or **any team captain**, not only a
captain playing in it — whoever is standing at the table can get the next game
going. It is not a privileged action in practice: only the on-deck match at a
free station can be started at all, so this cannot reorder anyone's game.
Players are deliberately excluded, since starting affects everyone queued behind.


### 7.2 Player dashboard

The default landing page for anyone with a cookie.

- **"You're up" banner** — large, unmissable, when the signed-in player's team (or entry) is `NOW_PLAYING` or `ON_DECK`. Includes the station name.
  Whatever is on *now* is listed first, ahead of anything merely on deck —
  stations sort alphabetically, and the one match under way must not be the
  last line of the banner. A free-for-all heat reads "All 4 teams" rather than
  listing every team.
- **What to do next, while there is something.** A card that is not finished
  gets a prompt and a button here (§9.1 has players fill it in "from their
  dashboard", and this is where a join link lands). A live draft gets a link to
  the board, and the captain on the clock gets the same "Your pick" panel the
  board shows them.
- **My next matches** — this player's team's upcoming matches across all games and days.
- **Live queue** — all stations, showing now playing / on deck / in the hole.
- **Standings snapshot** — top-line team points. Before anything has been
  scored no team is given a placing: they are all level on zero and the order is
  only alphabetical, so a gold, silver and bronze would be invented.

The dashboard runs no query it does not show the result of — it is the page
every phone polls every ten seconds. Sign out is not on it: it lives at the
bottom of the profile page and asks first, because getting back in means finding
a link or asking for a code.

### 7.3 Polling

- 10-second interval on the dashboard and queue; 5 seconds on the draft page.
- 30 seconds on the standings — it only moves when a game is scored, but it is
  the page that gets left open on a tablet or a TV, and a scoreboard that needs
  a reload is a scoreboard that is wrong.
- 15 seconds on a game's page, and only while that game is scheduled or under
  way. A bracket left open on a phone is exactly the stale-data-shown-as-current
  case below, so it has to refresh; it is slower than the queue because it is
  the heaviest page to render (§16.3 rule 5) and a finished game does not change.
- 15 seconds on the big screen (§17.5). One device, read from across a yard.
- **Refetch immediately on `visibilitychange` when the tab becomes visible.** Phones suspend background tabs, so a returning user would otherwise see stale data. This is the most likely real-world bug in the whole app.
- **Do not poll while the tab is hidden.** Nobody is looking, the refetch above
  covers the return, and requests are metered (§16.3 rule 5).
- Show a "last updated Xs ago" indicator and a reconnecting state on failure. Stale data presented as current is worse than an honest error.

---


### 7.4 Who the queue is talking to

The "you're up" banner is targeted at the **person**, not the team. In beer pong
a team fields two pairs, so telling all four or five players to go to the table
whenever either pair is called is wrong three times out of four, and a banner
that is usually wrong is one people stop reading.

A match is yours if you are assigned to an entry in it (§4.4). Two fallbacks
widen that back out, both deliberate:

- a **whole-team game** nudges the whole team, because everyone is playing;
- an entry with **nobody assigned** nudges the whole team, because assignment is
  optional and the alternative is telling nobody.

The queue page marks which side of a match is yours by the same rule, per side,
rather than marking every side that belongs to your team.

Its buttons follow who is looking: "Report result" only for someone who may
report that match (§8) — everyone else gets "Open game" — and both land on the
match itself rather than the top of its game. "Bump" is offered on matches
further back, not on the one already on deck.

**Short entry labels.** Previews and bracket cells show `T1 Kevin/Jake` — team
tag by draft position, plus the first names of the assigned players — falling
back to `T1-A` when nobody is assigned, and to the plain team name in a
whole-team game. Two players in one entry who share a first name get a last
initial each (`T1 Mike D/Mike S`), and only those two do, so the common case
stays short. Bracket cells wrap rather than truncate: a clipped name is the
exact failure the short form exists to prevent.
A full label reads "Team One — A vs Team Two — B", which says little at a glance
and does not fit a phone. The tag comes from `teams.draft_position`, never from
the stored label: labels are snapshots from generation time and a captain can
rename the team afterwards.

## 8. Scoring, editing, undo

- **Who can submit:** admin, plus either captain involved in a match, plus — in a game played by *part* of a team — any player assigned to an entry in that match (§4.4). Distributing this matters — one person entering every result for three days is a single point of failure, and that person wants to be drinking.
- **A whole-team game (`entries_per_team = 1`) stays captain-only.** Every player is on one side or the other, so widening it to players would let anyone score it and leave nobody accountable for the number.
- Because assignment is optional, captains keep their rights unconditionally. An entry with nobody assigned behaves exactly as it did before, and can never become a match nobody is able to score.
- Every submission records the submitter in `audit_log`.
- **Every completed match is editable.** Tap it, change the result, save.
- **An edit that changes only the scores undoes nothing.** Nobody moved, so no
  later match depended on the number. Only an edit that changes the winner
  takes the old result back, and that is recursive like undo — the wrong entry
  went through, so what it then played is void. The edit form says so before
  the button, and afterwards says how many later matches were cleared. Sending
  a score correction through the same undo wiped the rest of a finished
  bracket to add the cups to a round-one match.
- **A refused submission changes nothing.** If an edit is turned down — an entry
  that is not in the match, scores that contradict the winner — the result that
  was already there stands, along with everything downstream of it.
- **Undo:** clears the match result, recursively clears downstream bracket slots that were populated by it, resets those matches to `PENDING`, and removes the match from the queue's completed set.
- Because points are computed from `game_results` and standings from match rows, no points arithmetic needs unwinding. This is the payoff for the "derived, never mutated" rule.
- Editing a result after a game is `COMPLETE` requires the admin to re-mark the game complete, which recomputes `game_results`.
- **Score entry must survive a dropped request:** hold the form state in `localStorage`, retry the POST on failure, and show a persistent "not saved yet" badge until it succeeds. This is the entire offline story (see §12).
- **A result that arrives twice is saved once.** The retry can deliver a
  submission again long after the first copy landed — the request got through,
  the reply did not, the phone slept. An identical result is acknowledged and
  changes nothing. It is not an edit: an edit undoes the match first, undo is
  recursive, and a retry must never wipe the matches played in the meantime.
- **A submission is checked against what its sender was looking at.** Each one
  says whether it is a first report or an edit of a particular result. If the
  match has moved on since — the other captain reported it, or somebody changed
  or undid the result — it is refused with a message to look again, rather than
  applied on top. Two people may report one match, so this is the difference
  between a correction and a collision. The check is made on the match as it is
  with the game locked, not on a copy read before the lock — two reports sent
  at the same moment must not both see "no result yet".
- **The reply to an old send must not clear a newer one.** If somebody saves
  again while the first save is still on its way, the queue holds the newer
  answer. When the first request lands it is taken off the queue by itself;
  the newer one is still sent.
- **What the server said stays on the card until it is dismissed**, wherever
  the card ends up. An undo moves a match from "results" to "play now", and
  "undone, along with 3 matches that depended on it" used to go with the card
  it had been drawn on.

---

## 9. Profiles, logos, uploads

### 9.1 Self-service profiles

Each player fills in their own bio, ratings, and scouting report from their dashboard. The admin does not enter 17 profiles by hand. Admin can see a completion checklist and edit anyone's profile.

The admin can also correct a player's **name and email** from the same screen.
Those two come from the seed and identify the person — the name is on every
roster, bracket and audit row, and the email is where the link is sent — so
players cannot change them; the nickname is theirs. Before this, fixing a
misspelt name meant editing the seed file and re-seeding, which wipes every
card. Correcting one changes nothing else: the link, code, team and card stay.

Profiles should be open for editing before the draft so the scouting cards are populated when it matters.

### 9.2 Team identity

Captains can edit their **team name** and upload a **team logo** at any time. Both changes are logged. Team name is used everywhere the team appears; the logo appears on rosters, brackets, standings, and the queue.

### 9.3 File uploads

Player photos, team logos, and the central event logo.

- **Uploads go into Postgres as `bytea`, never the local filesystem.** Writing
  to `/public` breaks on every container host and on Vercel.
- The event logo is a static asset in the repo and may live in `/public`.
- Accept JPEG/PNG/WebP. Cap at 5 MB and 2000px on the longest side.
- The browser resizes to max 800px on a canvas before uploading, so a phone
  sends roughly 150 KB instead of 7 MB. Canvas re-encoding also drops EXIF,
  which keeps GPS coordinates out of the database.
- The server does not re-encode. It verifies that the magic bytes match the
  declared MIME type, reads the real dimensions out of the image header, and
  enforces the caps above. A client that skips the resize gets rejected, not
  trusted.
- Served from `GET /api/images/<id>` with
  `Cache-Control: public, max-age=31536000, immutable`. Safe because a replaced
  image gets a new `id`, so each browser fetches a given image exactly once and
  a replacement still appears immediately.

**Why Postgres and not S3.** Measured: a 4032x3024 photo resized to 800px is
about 200 KB at worst, and there are roughly 22 images in the whole event, so
total storage is a few megabytes. Against that, object storage costs four
environment variables, an SDK, an external account to configure per host, and
it splits the app's state across two systems — a `pg_dump` would not contain
the photos. §10.2 says all state lives in Postgres; this makes that true rather
than nearly true. The cost is that the app serves the images itself with no
CDN, which at 17 users with immutable caching does not matter.

### 9.4 Reading other people's cards

Profiles are for looking at, not only for filling in. Two read-only views. Both
require a credential, like everything else (§3.4) — "read-only" here means they
do not let you edit someone else's card, not that a stranger may read them:

- **`/players/<id>`** — a player's draft card: photo, bio, self-reported
  ratings, scouting report, team, pick number, and the Mister Irrelevant label
  (§1.1). Shows an edit link only to that player, or to an admin.
- **`/teams/<id>`** — a team's profile: logo, motto, where it sits in the table,
  its points per game, and the roster with every player linked to their card.

Ratings render as bars rather than bare numbers. They are self-reported and
decorative — they feed no scoring, seeding or matchmaking — and a precise
number invites people to read them as data.

The team page derives its points from the same leaderboard function
`/standings` uses, not from a query of its own, so the two can never disagree.

---

## 10. Stack and deployment

- **Framework:** Next.js (App Router), TypeScript, Tailwind.
- **Database:** PostgreSQL. **Drizzle** for schema and migrations.
- **API:** Next.js route handlers. **No separate backend. No AWS Lambda.** Generating a bracket for 8 entries is microseconds of work; there is nothing to offload.
- **No Supabase.** It does not provide PIN auth or offline sync out of the box, so it buys nothing here and adds a dependency.
- **Email:** none required (see §3.2). If added later, Resend.

### 10.1 Containerized, host-agnostic

Ship a `Dockerfile` and a `docker-compose.yml`.

- Multi-stage build on `node:22-alpine`.
- **Set `output: 'standalone'` in `next.config.js`.** This takes the image from roughly 1 GB to roughly 150 MB. Without it, deploys are slow and painful.
- `docker-compose.yml` runs the app plus a Postgres service for local development, so migrations and queries are exercised against a real database.

This keeps DO App Platform, a DO Droplet, Fly, Render, Railway, and Cloud Run all available. **Note that Vercel ignores the Dockerfile** — it builds from source with its own pipeline. That path stays open too, but only as long as the constraints below hold.

The event runs on **Cloudflare Workers** (§15.4, §16), which does not use the
Dockerfile. The container path is kept anyway: it is the full local run
(`docker compose up --build`), and it is the fallback if Workers misbehaves on
the day. Application code therefore has to work on both, which is what §16.3
spells out.

### 10.2 Stateless constraints — do not violate

These are what keep every host viable:

- No writes to the local filesystem. Uploads go into Postgres (§9.3).
- No in-memory state that assumes a single long-lived process (no module-level caches holding draft state, no in-process queues).
- No background workers, cron loops, or custom WebSocket server. All liveness comes from client polling.
- All state lives in Postgres.

### 10.3 Environment

`DATABASE_URL`, `SESSION_SECRET`, `ADMIN_CREDENTIAL`.

That is the whole list. There is deliberately no object storage configuration —
see §9.3.

Plus one non-secret switch: `WORKERS_RUNTIME=1`, set by `wrangler.jsonc` on
the Workers host and nowhere else. It selects the per-request database pool
that Workers requires (§16.3). In the container it is unset and the module-level
pool is used. It does not belong in `.env`.

---

## 11. UI

Detailed styling is deferred; the following are structural requirements.

- **Mobile-first.** Design at 390px width and scale up. The bracket view is the hard case — use horizontal scroll with a sticky round header rather than trying to fit 8 entries on a phone screen.
- **Light, very high-contrast theme by default.** This overrides the earlier dark-mode recommendation, which was wrong for the use case: dark themes wash out badly in direct sunlight, and outdoors the screen will be at maximum brightness anyway, which dominates battery draw far more than pixel color does. A dark mode toggle is welcome as a nice-to-have; it must not be the default.
- **Bottom nav (5 items):** Queue · Games · Standings · Draft & Rosters · Me. Admin is a separate gated route, not a nav item.

  Amended from 4. "Games & Standings" was one slot; in practice the leaderboard
  sat on top and the games list below it, so the games — the thing people
  actually want to open — were buried under the table. "Who is winning" and
  "what is being played" are different questions and now have a tab each.
  Five items still clear the 44px tap target at 390px, at 78px each.
- Every team appears with its logo and color wherever it's named.
- Tap targets ≥ 44px. Assume unsteady hands.
- **A game's page leads with what can be played now.** Matches with both sides
  known and no result come first, the one under way at the top, each with its
  result form one tap away. Then the table or bracket; then results, newest
  first, since the result most likely to need fixing is the one just entered;
  matches still waiting on an earlier result fold away, because they show
  nothing the bracket does not. A link from the queue lands on the specific
  match with its form already open.

  It used to list every match in bracket order underneath the bracket. For beer
  pong that is fifteen cards, and the one somebody was standing at the table
  waiting to report sat several screens down between finished and unplayable
  ones.
- **Editing and undo sit behind one button** on a finished match, rather than as
  two full-size buttons on every result. Undo keeps its own confirmation (§8).
- **A refused save keeps what was typed.** A form posted straight to a server
  action is cleared by React once the action has run, and that includes the
  action answering with an error — so a photo the server turned down emptied
  the whole profile card, and a typo in a new game's points emptied the game
  form. The forms people type into are submitted by hand instead
  (`app/keep-form.ts`). "Add a game" still clears after a game is actually
  added.
- **A question is withdrawn when what it asked about changes.** The draft's
  "draft Sam to Team One with pick 4?" is tied to the pick it was asked on; if
  the clock moves while it is open it goes away, rather than turning into a
  live "to Team Two with pick 5?".

---

## 12. Explicitly out of scope

Do not build these. Each was considered and rejected.

- **PWA, service workers, offline sync, IndexedDB, background sync.** The headline benefit — queue a score offline and background-sync it later — **does not work on iOS**, where Safari has never implemented the Background Sync API. Most guests will be on iPhones. It would be the most bug-prone code in the project, nearly impossible to test before the event, and it would produce stale-data-presented-as-live, which is worse than an honest offline banner. The `localStorage` retry in §8 covers the realistic failure mode, which is a dropped request, not a two-hour outage. Bring paper scorecards as the real backup.
- **S3-compatible object storage** (DO Spaces, Cloudflare R2, `@aws-sdk/client-s3`).
  Reversed after measuring: ~22 images at ~200 KB each is a few megabytes, which
  Postgres holds without noticing. Object storage would add four environment
  variables, an SDK, and an external account to set up per host, and would put
  half the app's state outside the database. See §9.3.
- **A server-side image processing library** (`sharp` and friends). The browser
  already resizes on a canvas before upload, and the server validates rather
  than re-encodes, so the native dependency and the ~28 MB it adds to the image
  buy nothing here.
- Native mobile apps.
- SMS / Twilio / push notifications.
- Email/password accounts, OAuth, social login, password resets.
- Payments.
- A draft clock, auto-pick, or draft-order randomizer.
- Format-based automatic point weighting (see §6.4).
- Bench/rotation logic for the 5-player team. The 5th player subs in freely; nobody will audit this.
- Real-time WebSockets. Polling is sufficient at this scale and keeps the app stateless.

---

## 13. Known games

The game list is intentionally admin-managed and incomplete. Confirmed so far:

| Game | Format | Entries/team | Notes |
|---|---|---|---|
| Beer Pong | `DOUBLE_ELIM` | 2 | 8 entries. Spans all 3 days. **The primary driver of the queue system.** |
| Flip Cup | `ROUND_ROBIN` or `DOUBLE_ELIM` — TBD | 1 | Whole team |
| TBD relay(s) | `RANKED_FFA` | 1 | All teams at once, ranked finish |
| Several others | mostly `ROUND_ROBIN` | 1 | Every team plays every other once |

Build and test the engine against these three formats. Seed the development database with beer pong (8 entries, double elim) as the primary test case, since it exercises byes, same-team seeding, losers-bracket routing, the grand-final reset, undo, and multi-day queueing all at once.

---

## 14. Build order

Each phase should be independently verifiable, and `npm test` passes at the end
of every phase. What earns a test and what does not is in CLAUDE.md; the short
version is that complex logic, anything touching undo, and database invariants
get tests, and UI does not.

**Phase 0 — Skeleton.** Next.js + Tailwind + Drizzle + Docker + docker-compose with Postgres. Migrations run. `output: 'standalone'` set. Deploys to the chosen host with a hello-world page.

**Phase 1 — Data and auth.** All tables. Seed script with 17 real names and 4 teams. Auth module per §3 with the chosen strategy behind the `identify()` interface. Admin console shell with credential list.

**Phase 2 — Profiles and teams.** Self-service profile editing, photo upload into Postgres (§9.3), captain team name + logo editing. Verifiable: a player can fill in their own card end to end and it renders.

**Phase 3 — Draft.** Snake order computation, single-picker enforcement (server-side), draft board, pick history, admin override and undo, Mister Irrelevant assignment. Verifiable: 13 picks complete correctly and pick 13 gets the label.

**Phase 4 — Engine.** All three generators. Double elim first and most carefully: pre-generated skeleton, wired pointers, same-team seed separation, grand final reset. Verifiable: 8 entries produce a mathematically correct bracket, and a full simulated run-through crowns the right winner.

**Phase 5 — Scoring, editing, undo.** Result submission by admin or either captain, edit, recursive undo, `game_results`, computed leaderboard with tie-breakers, audit log. Verifiable: undoing a mid-bracket match cleanly reverts downstream state and standings.

**Phase 6 — Queue and dashboard.** Auto-advancing station queues, "you're up" banner, polling with `visibilitychange` refetch, `localStorage` score-entry retry.

**Phase 7 — Polish.** Styling, logos, bracket layout on mobile, empty states, a dry run with fake results across all three days.

**Phase 8 — Deployment (Cloudflare Workers).** The host, per §15.4, described
in §16. Built first as a demo so the app could be shared before the event; it
held up, and it stayed. Verifiable: the custom domain serves the app against
the managed Postgres, a magic link signs in, and an admin undo commits through
the pooling endpoint (§16.5).

---

## 15. Open decisions

1. ~~**Auth strategy**~~ — RESOLVED: per-person magic links with the 6-digit
   day-of backup codes. The shared-team-PIN alternative was removed from §3.
   ADMIN comes from a `players.is_admin` flag, so the admin's own magic link
   grants it; `ADMIN_CREDENTIAL` remains as a break-glass elevation for an
   already-identified person, which keeps `audit_log.actor_person_id` populated.
2. ~~**Flip cup format**~~ — RESOLVED as a runtime choice, not a build-time
   one. Flip cup runs with 4 entries and may be round robin, single
   elimination, or double elimination; the call gets made in the admin console
   when the game is configured. `SINGLE_ELIM` was added to §4.3 and §6.2 so all
   three are actually available.
3. ~~**Remaining game list**~~ — RESOLVED: games are admin-managed and added on
   the go, per §4.3. Only beer pong is fixed (`DOUBLE_ELIM`, 2 entries per
   team, spans all 3 days). Each game's `points_matrix` is set when the game is
   created, so no game list needs to exist in advance.
4. ~~**Host**~~ — RESOLVED: **Cloudflare Workers** with a managed Postgres,
   at `https://kflessgames.kevin-flessa.com`. §16 is the spec for it.

   It was built as a throwaway demo while DO App Platform and a DO Droplet were
   the candidates, and it held up, so it stayed. It is the one host that
   affects application code — Workers cannot run the container, and its
   request isolation forbids reusing a database pool across requests — so the
   constraints that follow are rules in §16.3 rather than a revert checklist.
   The `Dockerfile` is kept as the full local run and as the fallback host
   (§10.1); nothing in application code assumes either host beyond §16.3.

---

## 16. Hosting: Cloudflare Workers

Resolves §15.4. Began life as a demo host; promoted because it worked. The
`Dockerfile` and `docker-compose.yml` are unchanged and remain the local run
and the fallback (§10.1).

### 16.1 What it is

Three pieces, only one of which is Cloudflare's:

- **Cloudflare Workers** runs the app, built by `@opennextjs/cloudflare`
  (`npm run cf:deploy`). Configuration is `wrangler.jsonc` and
  `open-next.config.ts`.
- **A managed Postgres elsewhere** — Workers has no database. `DATABASE_URL`
  must point at a **pooling** endpoint (16.3).
- **Migrations, seeding and backups run from a laptop** against that database
  directly, using its **direct** (non-pooling) URL. Nothing about `scripts/`
  changes. `pg_dump` in particular needs a session-level connection, which a
  transaction-mode pooler does not give it.

No R2 bucket, and no incremental cache configured. That is deliberate: §12
rejects R2, and every route here is `force-dynamic` because standings, the
queue and the draft are derived at read time, so there is nothing to cache.

### 16.2 Hostname

`https://kflessgames.kevin-flessa.com` is the URL, and the only one. The
default `*.workers.dev` hostname is disabled (`"workers_dev": false` in
`wrangler.jsonc`) so that nobody redeems a magic link on a second host.

The session cookie is host-only, deliberately — a `domain` attribute scoped to
`.kevin-flessa.com` would share it with every other subdomain of a personal
domain. `/admin` builds join links from the request's own `Host` header, so
links must be copied while browsing the real hostname.

The domain lives in the Cloudflare dashboard rather than `wrangler.jsonc`, so
`wrangler deploy` does not touch it.

### 16.3 Constraints application code must respect

These are the rules that follow from the host. They are not optional, and a
change that breaks one is a bug even if `npm test` is green.

1. **One database pool per request on Workers.** Workers gives every request
   its own I/O context, and a socket opened for one request may not be used by
   the next — a module-level pool that survives between requests fails with
   "Cannot perform I/O on behalf of a different request". `lib/db/index.ts`
   therefore builds a fresh single-connection pool per `getDb()` when
   `WORKERS_RUNTIME=1`, and lets `pg` open the socket lazily on the first
   query. The container keeps the module-level pool. Both branches stay.
   **Take one handle per request and pass it down.** Every handle is a
   connection: a TCP and TLS handshake before its first query, kept open after
   it. Cloudflare also limits how many connections one invocation may have
   open at once — six, TCP sockets included — and makes the next one wait. With
   each helper opening its own, the dashboard used six per poll and eight
   during a live draft, and a profile save with a photo used seven. So a page
   or an action calls `getDb()` once and hands it to whatever it calls; the
   loaders, `recordAudit` and the upload helpers all take one. The dashboard
   now uses two.

   The one thing never to do with a shared handle: await something that uses
   it from **inside that handle's own transaction callback**. On Workers the
   pool holds one connection, the transaction has it, and the inner query
   waits for the transaction that is waiting for it. It does not show up
   locally on the container path, where the pool holds ten.
2. **`DATABASE_URL` on the Worker is a pooling endpoint.** Connection reuse has
   to happen on the Postgres side, because of rule 1. Transaction-mode pooling
   is fine *as long as every row lock is taken inside a transaction*, so it
   stays on one server connection for its whole life. The two that exist
   (`app/draft/actions.ts`, `lib/engine/submit.ts`) are. **Any new
   `select … for update` must be inside a transaction too.**
3. **No Hyperdrive.** It would remove the need for a pooling endpoint, but its
   query cache is on by default with a 60-second TTL, and this app polls every
   5–10 seconds and derives everything at read time, so a 60-second read cache
   would show stale standings and a stale queue.
4. **Bundle size.** The Worker bundle is 1.80 MB gzipped against a 3 MB limit
   on the Free plan (it was 1.54 MB when first measured, 1.70 MB after the
   usability pass in §16.6, and the extras in §17 added the rest — no new
   dependency among them). Check it after adding any dependency. The upload
   step prints it; to see it without deploying, run `npm run cf:build` and then
   `npx wrangler deploy --dry-run --outdir <somewhere>` and read "Total Upload".
5. **CPU time, and requests per day.** Workers meters CPU time per request, and
   the budget depends on the plan — the Free plan's is 10 ms, the paid plan's
   is not a constraint here. I/O waits do not count; rendering does.
   Observability is enabled in `wrangler.jsonc`, so the dashboard shows CPU
   time per request. Confirm the plan and the numbers on the dashboard and
   queue pages before the event, with the dry-run data loaded.

   The Free plan also caps **requests at 100,000 a day**, and polling is what
   spends them: every tick is two requests — the pulse and the refresh (§7.3)
   — so one phone with the dashboard open costs 12 a minute, 720 an hour.
   Seventeen phones open for an hour each is about 12,000; the cap is roughly
   140 phone-hours a day. That is enough, but it is a number to know rather
   than discover, and past it every request fails until midnight UTC. The
   poller does not tick while its tab is hidden, so a laptop left in the
   background does not eat into it. The paid plan removes both limits for the
   price of a beer.
6. **The container path keeps working.** It is the fallback. Nothing may be
   added that only runs on Workers, and `output: 'standalone'` stays set.
7. **Node 22** to build and deploy; Wrangler refuses Node 20. Local `next dev`
   still runs on 20, which is how a Node-22-only API can pass typecheck and
   crash at runtime. Prefer 22 everywhere.

### 16.4 Deploy and operate

- Secrets are pushed once with `wrangler secret put`: `DATABASE_URL` (the
  **pooling** URL), `SESSION_SECRET`, `ADMIN_CREDENTIAL`. They are write-only.
- Migrate and seed from a laptop with the **direct** URL, then
  `npm run cf:deploy`. A deploy with no new migration needs nothing else.
- Back up with `npm run db:backup` and the **direct** URL — before and after
  each day of the event. The README has the restore procedure.
- `.dev.vars.example` → `.dev.vars` and `npm run cf:preview` runs the real
  Worker locally in `workerd` against whatever `DATABASE_URL` it names.

### 16.5 What was verified

Built and run locally in `workerd` against the compose Postgres, then deployed:

- Worker bundle 1.54 MB gzipped, inside the 3 MB Workers Free limit.
- `pg` reached Postgres over TCP from `workerd`: `/api/health` returned
  PostgreSQL 17.11, 13 tables, 17 players.
- `/`, `/queue`, `/games`, `/draft` and `/admin` all rendered.
- A magic link signed in, and an admin undo of the beer pong grand final
  committed through an interactive transaction holding a `select … for update`:
  `game_results` 8 → 0, complete matches 14 → 13, game `COMPLETE` → `ACTIVE`,
  with a `result.undo` row in `audit_log` attributed to the right actor.
- The custom domain serves the app against the managed database, and `/admin`
  emits join links on that hostname.

### 16.6 Re-verified after the usability pass

A later round of fixes changed result submission, the draft and the queue, and
added one migration (`0007`, §5.1). Built and run locally in `workerd` against
a migrated Postgres, driven through a phone-sized browser:

- Worker bundle 1.70 MB gzipped.
- Every page rendered with no console errors and no 5xx: `/`, `/queue`,
  `/games`, a game, `/standings`, `/draft`, `/me`, `/admin`, `/admin/games`,
  `/admin/audit`.
- A magic link signed in. A result was reported from the queue's link to its
  match, then undone, and the undo cascaded — the same interactive transaction
  and `select … for update` as §16.5.
- The pick order was changed and saved: `set constraints … deferred` inside a
  transaction, which is transaction-scoped and so safe through the pooling
  endpoint (rule 2).
- A draft board opened before the start went live by itself, showed "Your
  pick" to the captain on the clock, and took a two-tap pick.

Not verified here, because it needs the real account: the deploy itself, the
custom domain, and CPU time per request on the plan in use (rule 5). The
dashboard does fewer queries per poll than it did; game pages and the
standings now poll as well (§7.3), which is more requests while people are on
them.

### 16.7 Re-verified after the extras

§17 added three migrations (`0008` the announcement, `0009` the awards switch,
`0010` the album), three pages (`/tv`, `/awards`, `/album`) and a row lock in
the album upload. Built and run locally in `workerd` against a migrated
Postgres, driven through a browser:

- Worker bundle 1.80 MB gzipped.
- Every page as the admin, a captain and a player — 31 routes each — with no
  console error, no 5xx, no horizontal overflow at 390px, and no tap target
  under 44px.
- Each extra end to end: records and the scouting verdicts, the results feed
  and its links, points remaining, an announcement posted and seen on a second
  phone without a reload, the big screen at 1920, 1024 and 390 wide, the awards
  hidden then revealed then hidden, a draft through pick 13 with every pick
  announced on a watching phone, and the album from upload to take-down.
- The album's upload transaction — a `select … for update` on the uploader's
  row, inside a transaction, on the Worker's single connection (rule 2). Four
  uploads sent at once by someone with one slot left: one stored, three
  refused.
- Every new action refused when its request was replayed by somebody not
  allowed to make it — a captain, a player, and nobody signed in.
- The earlier flows again: report and undo through the queue, every older
  form, queue controls, result edits.

What it costs, against rule 5: the dashboard reads two more small queries a
poll for the results feed and nothing for the announcement; the queue page
reads one small row a poll for the announcement. The big screen is
one more poller, at 15 seconds. The album is not polled; a page of it is up to
24 image requests the first time a phone opens it and none after, since images
are cached for good.

Not verified here, as before: the deploy, and CPU time on the plan in use. An
album photo is up to 600 KB that the Worker copies out of Postgres, against
about 200 KB for a player photo — worth a look in the Cloudflare dashboard
with a few real photos in.

---

## 17. Extras

Added after the build, at the organiser's request, for the fun of it. Nothing
in this section changes how a result is scored. Each one obeys the rules the
rest of the document sets: derived at read time rather than stored (§2), polled
rather than pushed (§7.3), signed-in only (§3.4), and inside the host's limits
(§16.3).

### 17.1 Player records, and "scouting report vs reality"

Every player has a win-loss record, derived from the completed match rows each
time it is read. Undo a result and the win goes with it.

Who a result belongs to:

- If the captain named players for the entry (§4.4), those players and only
  those. A beer pong pair that lost does not hand a loss to the pair that did
  not play.
- If nobody was named and the game is played by the whole team, everyone on the
  team.
- If nobody was named and the team fields several entries, nobody. The app
  does not know who played, and guessing would hand out records at random.

Byes, free-for-all heats and matches with no winner recorded count for nothing.

A result belongs to the entry, and the entry's players are whoever is in its
lineup now. A captain who changes a lineup halfway through a bracket (§4.4
allows it until the game is complete) moves that entry's earlier wins and
losses to the new players with it. The app does not keep who was in an entry
match by match, and for a weekend of beer pong it does not need to.

A player's card sets the record beside the number they gave themselves: the
mean of their eight ratings against the percentage of matches they have won,
both on a 0-100 scale. From three matches on, a gap of 25 or more either way
earns a label — **Oversold** or **Sandbagger** — and anything closer is **As
advertised**. The record is also on each roster row of the team page. Nothing
is shown before a first decided match.

This reads the ratings; it is not read by anything. §4.1 stands: scouting
ratings never feed scoring, seeding or matchmaking.

### 17.2 Latest results

The dashboard lists the five newest results under the live queue: "Team Two —
A beat Team One — B", the game, how long ago, and the score when one was
entered. A row links to that match's card (§7.2's deep link); a heat reads
"Team One won the heat" and links to its game.

There is no feed table. The list is the newest completed match rows, read each
time, so an undone result is gone from it on the next poll. Byes and matches
with no winner recorded are not results and are not listed — and a bye is left
out by the query itself, before the limit is applied: a bye is stamped with
the moment its bracket is built, so a bracket with byes would otherwise fill
the top of "the newest few" the instant it was scheduled. It costs the
dashboard two small queries per poll (§16.3 rule 5), which is why it reads only
the newest few rows rather than the whole event.

### 17.3 Points still on the table

The standings say how many points one team can still win, and from which
games: the sum, over every game that exists and has not been scored, of the
most a single team could take from it.

- By placement (every format but round robin): a team's entries filling the
  best-paid placements, one each — first and second for a team with two
  entries. `BEST` aggregation counts one.
- Round robin: each of a team's entries beating every entry of every other
  team, plus one win from each match its own entries play each other, times
  `points_per_win`.

A game with no points set is listed as such and left out of the total. Each
team behind the leader also shows how many points back it is. The ceiling is
read from each game's configuration as it stands; the admin can still change
a scheduled game's entries per team (§4.3), and the figure follows the setting
rather than the bracket already built.

It is a ceiling and nothing more. The page does not say who can still win or
who is out: that would need the state of every bracket, and the admin adds
games as the weekend goes (§4.3), so "cannot be caught" would hold only until
the next one appeared. The number is derived on every read; reopening a game
puts its points back.

### 17.4 Announcements

The admin can put one short message on every dashboard, the queue and the big
screen (§17.5): "Lunch at 1. Beer pong finals at 3." It appears within one
poll (§7.3) — nothing is pushed, in keeping with §12.

- One message at a time. Posting replaces the one that is up.
- Plain text, up to 280 characters and four lines, rendered as text and never
  as markup.
- Stored on `event_state` — two columns on the single row the dashboard reads
  on every poll anyway, so showing it there costs no query; the queue page
  reads that row once per poll for it — with check constraints mirroring the
  limits (migration `0008`).
- Long words wrap. A pasted link is one long word, and it must not widen
  every dashboard.
- Admin only, enforced in the action, and audited with the text it replaced.
  Taking a message down leaves the words in the box, so putting it back is one
  tap; the audit log has every earlier one.
- A roster reset clears it. A message posted to the demo roster has nothing to
  say to the real one.

### 17.5 The big screen

`/tv` is one page for a television, a laptop or a tablet against a cooler: the
standings in type that reads across a yard, what is being played and what is
next at each station, the last few results, and the announcement.

- Read-only. Nothing on it can be tapped to change anything.
- Signed-in only (§3.4), like every page: whatever shows it uses somebody's
  link or code first. It carries team names and nothing a player's own
  dashboard does not.
- Type is sized in viewport widths, so the same page fills a 1080p television
  and still reads on a tablet. The bottom nav is not drawn on it.
- It polls every 15 seconds (§7.3). One device, so about 8 requests a minute
  against the allowance in §16.3 rule 5.
- It asks the browser to keep the screen awake through the Screen Wake Lock
  API. That is a request made by the page while it is visible — no service
  worker, nothing installed (§12) — and where it is unavailable the screen just
  sleeps as usual.

Standings and the admin console link to it.

### 17.6 Awards night

`/awards` is the closing ceremony on one page, laid out to be screenshotted:
the champions with their logo, points and roster, the other three placings,
and the awards below.

**Hidden until the admin reveals it.** Until then everyone but the admin gets a
"not yet" page, and that page reads no results at all — there is nothing in it
to find. The admin sees a preview and a **Reveal to everyone** button; once
tapped, the page changes on every phone by itself and the dashboard says "The
awards are in". **Hide the awards again** is the undo. The switch is one
timestamp on `event_state` (migration `0009`), admin-only in the action,
audited, and cleared by a roster reset.

The awards themselves are never stored. They are derived from results, the
draft order and the self-reported ratings each time the page is read, so
correcting a result corrects them. Each rule is one a person could apply with a
pencil:

| Award | Who |
| --- | --- |
| Most valuable player | Most match wins; level on wins, fewer losses. Identical records share it. |
| Steal of the draft | Picked in the second half of the draft (picks 7-13), at least three matches, won at least half. Best win percentage, then most wins, then the later pick. |
| Bust of the draft | Picked in the first half (picks 1-6), at least three matches, won fewer than half. Worst win percentage, then most losses, then the earlier pick. |
| Mister Irrelevant | Always mentioned (§1.1). "Mister Irrelevant's revenge" if the last pick won at least half their matches. |
| Most oversold / Biggest sandbagger | The widest gap each way between the card's overall rating and the win percentage, among those §17.1 labels Oversold or Sandbagger. |
| Biggest blowout / Closest call | The widest and the narrowest margin among matches somebody entered scores for; the more recent of two equal ones. No "closest" when there is only one margin to speak of. |

Records are §17.1's. An award with nobody qualifying is simply not shown. While
any game is unscored the page says the results are not final.

A margin is the size of the gap between the two scores, whichever side has the
larger number: bracket scores are not checked against the winner, and some
games are won by the lower score.

What the reveal hides is the awards. The things they are made from are not
secret and are not meant to be: records are on team pages and the Oversold
and Sandbagger labels are on player cards all weekend.

None of this is an input to anything. It reads the ratings; §4.1 stands.

### 17.7 "The pick is in"

When a poll brings a new pick (§5.2's five seconds), every draft board that is
open announces it full screen: the player's photo, name and nickname, the team
they went to in that team's colour, and the pick number. The last pick is
introduced as "And with the final pick" and wears the Mister Irrelevant chip
(§1.1).

- Only picks that arrive while the board is open. Opening the board late does
  not replay the draft.
- Several picks between two polls announce the latest only.
- An undo (§5.4) is not announced and withdraws an announcement still on
  screen. The pick that replaces it carries the same number and is announced —
  including when the undo and the re-pick both land between two polls, so the
  board only ever sees the same pick number with a different player in it.
- A tap anywhere, Escape, or seven seconds takes it away. Nothing about the
  draft waits on it — it is not a clock (§12), and the captain who picks next
  is never held behind it.

Display only: the rule for when to announce is `lib/draft-announce.ts`, and no
request is made for it beyond the poll the board was already doing.

### 17.8 The shared album

`/album` is everyone's photos of the weekend in one place, newest first, two
dozen to a page. Any signed-in guest can add one with an optional caption.

**Where the bytes go.** Into `images`, exactly like a player photo (§9.3):
`bytea` in Postgres, validated from the bytes, served by `/api/images/<id>`. An
`album_photos` row (migration `0010`) holds who added it, the caption, and
whether it has been taken down. No object storage and no server-side image
library — §12 stands.

That is a bigger ask of Postgres than §9.3 measured for, so the album has
caps of its own, all enforced on the server whatever the browser did:

- **Twelve photos a person**, counted inside the transaction that stores one,
  with that person's row locked so two uploads at once cannot both be the
  twelfth. Photos they have taken down still count — otherwise taking one down
  would hand the slot back.
- **600 KB and 1600px a photo**, against 5 MB and 2000px for a player photo.
  The browser shrinks to 1280px first and keeps trying smaller until it is
  under; a client that skips that is refused. Seventeen people at the limit is
  about 120 MB at the very worst, and a realistic weekend is a few tens.
- JPEG, PNG or WebP by magic bytes, as everywhere. A caption is one line of at
  most 120 characters.

**Taking a photo down.** Whoever added it, or the admin, can take a photo
down; nothing is deleted, so it can be put back (every destructive action has
an undo). The admin can put anything back. A guest can put back a photo they
took down themselves, but not one the admin took down — or taking one down
would mean nothing. A photo that is down is listed only to its owner and the
admin, and the image route refuses its bytes to anyone else, so knowing the
address is not enough to fetch it.

What that cannot do is reach into a phone. Images are served to be cached for
good (§9.3) — that is what makes an album of two hundred photos cheap — so a
browser that already loaded a photo keeps its copy and never asks again. A
photo that is taken down is gone from the album for everyone and unavailable
to anyone who had not seen it; it is not recalled from the devices that had.
Nothing could do that: they might equally have saved it.

A caption wraps wherever it has to. Without that, one long word in a caption
widens its column and the whole album scrolls sideways.

Every add, take-down and put-back is audited. A roster reset empties the album
with the images it rides on.

The page is not polled. It is somewhere people go, and re-rendering it every
ten seconds for whoever left it open would spend requests (§16.3 rule 5) on
nothing.

### 17.9 Side contests

Not a feature — a use of one. A `RANKED_FFA` game (§6.4) is "rank the four
teams and pay by placement", which is also a best-costume contest, a best team
name, or a relay somebody made up on Saturday. Add it as a game with a small
points matrix, schedule it, and record the finishing order.

