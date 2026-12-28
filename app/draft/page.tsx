import Link from 'next/link';

import { Poller } from '@/app/poller';
import { isAdmin, requireIdentity } from '@/lib/auth';
import { loadDraftState } from '@/lib/draft-state';

import { AdminControls } from './admin-controls';
import { DraftOrderForm } from './order-form';
import { PickAnnouncement } from './pick-announcement';
import { PlayerPool } from './player-pool';
import { EmptyState, PageHeader, SectionHeading, TeamMark } from '@/app/ui';

export const dynamic = 'force-dynamic';

/** SPEC.md §5.3. Credential required, like every page but /join (§3.4). */
export default async function DraftPage() {
  const identity = await requireIdentity();
  const draft = await loadDraftState();

  const admin = isAdmin(identity);
  const onTheClock = draft.onTheClock;

  // A captain may pick only on their own clock. The admin may pick for whoever
  // is on the clock. Cosmetic — actions.ts re-checks this (SPEC.md §5.2).
  const isMyClock = Boolean(
    identity && onTheClock && identity.personId === onTheClock.team.captainId,
  );
  const canPick =
    draft.status === 'LIVE' && !draft.paused && Boolean(onTheClock) && (isMyClock || admin);

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-5 px-4 py-6">
      {/*
        The status is the kicker and "Draft" is the title, matching the other
        pages — a page whose big heading reads "Not started" does not say where
        you are, and the two-word statuses wrapped the heading onto three lines
        at 390px.
      */}
      <PageHeader
        eyebrow={
          draft.status === 'NOT_STARTED'
            ? 'Not started yet'
            : draft.status === 'LIVE'
              ? draft.paused
                ? 'Paused by the admin'
                : 'On the clock'
              : 'Draft complete'
        }
        title="Draft"
        action={
          <Link href="/" className="btn btn-quiet">
            Home
          </Link>
        }
      />

      {/*
        Polls from the moment the page is open, not only once the draft is
        LIVE. SPEC.md §5.2 asks for 5 seconds while live; stopping there meant
        a captain who opened the board early sat looking at "not started" until
        they reloaded by hand, with the draft already under way. A finished
        draft is the one state that does not change, so it does not poll.

        The shared poller rather than one of its own, so the draft gets the
        same "can't reach the server" state §7.3 asks for — a captain who has
        dropped off the wifi must not go on reading "waiting on someone else".
      */}
      {draft.status !== 'COMPLETE' && <Poller intervalMs={5000} />}

      {/*
        SPEC.md §17.7. Mounted in every state, the finished draft included: the
        poll that brings pick 13 also brings COMPLETE, and that is the one
        announcement nobody should miss.
      */}
      <PickAnnouncement
        totalPicks={draft.totalPicks}
        latest={
          draft.history[0]
            ? {
                pickNumber: draft.history[0].pickNumber,
                playerId: draft.history[0].player.id,
                round: draft.history[0].round,
                playerName: draft.history[0].player.fullName,
                nickname: draft.history[0].player.nickname,
                photoUrl: draft.history[0].player.photoUrl,
                teamName: draft.history[0].teamName,
                teamColor: draft.history[0].teamColor,
                isMisterIrrelevant: draft.history[0].player.isMisterIrrelevant,
              }
            : null
        }
      />

      {/*
        The picker's own device says so, in the one style reserved for things
        that must not be missed. "On the clock: Team Two / Captain Two" is easy
        to read as somebody else's turn when you are Captain Two.
      */}
      {canPick && isMyClock && onTheClock && (
        <section role="alert" className="card-shout foam-edge mt-3">
          <p className="display text-[2.4rem] text-amber-bright">Your pick</p>
          <p className="mt-1 text-lg font-bold leading-tight">
            Pick {onTheClock.pickNumber} of {draft.totalPicks}, for {onTheClock.team.name}.
          </p>
          <a href="#pool" className="btn btn-primary mt-4 w-full">
            Choose from the pool
          </a>
        </section>
      )}

      {draft.status === 'LIVE' && onTheClock && (
        <section className={`card-hot ${canPick && isMyClock ? '' : 'foam-edge mt-3'}`}>
          <p className="eyebrow">
            Pick {onTheClock.pickNumber} of {draft.totalPicks} &middot; Round {onTheClock.round}
          </p>
          <div className="mt-2 flex items-center gap-3">
            <TeamMark
              colorHex={onTheClock.team.colorHex}
              logoUrl={onTheClock.team.logoUrl}
              size={52}
            />
            <div className="min-w-0">
              <p className="display truncate text-2xl">{onTheClock.team.name}</p>
              <p className="text-base text-muted">{onTheClock.team.captainName}</p>
            </div>
          </div>

          {draft.paused && (
            <p className="mt-3 text-base font-black uppercase">Paused — nobody can pick.</p>
          )}

          {!draft.paused && !canPick && (
            <p className="mt-3 text-base font-bold">Waiting on {onTheClock.team.captainName}.</p>
          )}

          {canPick && !isMyClock && admin && (
            <p className="mt-3 text-base font-bold">You&apos;re picking for them as admin.</p>
          )}

          {draft.upcoming.length > 0 && (
            <div className="mt-4 border-t-[3px] border-ink pt-3">
              <p className="eyebrow">Up next</p>
              <ol className="mt-1 flex flex-col gap-0.5">
                {draft.upcoming.map((slot) => (
                  <li key={slot.pickNumber} className="flex justify-between gap-3 text-base">
                    <span>
                      <span
                        aria-hidden
                        className="swatch mr-2 align-middle"
                        style={{ backgroundColor: slot.team.colorHex }}
                      />
                      {slot.team.name}
                    </span>
                    <span className="tabular-nums text-muted">Pick {slot.pickNumber}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </section>
      )}

      {draft.status === 'NOT_STARTED' && (
        <EmptyState>
          The draft hasn&apos;t started. {draft.totalPicks} picks across {draft.teamCount} teams,
          snake order by draft position. Position 4 gets the last pick &mdash; and Mister
          Irrelevant.
        </EmptyState>
      )}

      {draft.status === 'COMPLETE' && (
        <p className="card text-base font-bold">
          All {draft.totalPicks} picks are in. Rosters are final.
        </p>
      )}

      {admin && (
        <AdminControls
          status={draft.status}
          paused={draft.paused}
          picksMade={draft.picksMade}
          totalPicks={draft.totalPicks}
        />
      )}

      {/*
        SPEC.md §5.1: the admin enters the pick order. Offered only while it
        can still change — before the draft starts, with nothing picked — and
        the action checks the same thing (lib/draft.ts).
      */}
      {admin && draft.status === 'NOT_STARTED' && draft.picksMade === 0 && (
        <DraftOrderForm
          totalPicks={draft.totalPicks}
          teams={draft.teams.map((team) => ({
            id: team.id,
            name: team.name,
            colorHex: team.colorHex,
            captainName: team.captainName,
          }))}
        />
      )}

      {/*
        The pool sits above the rosters while there are still picks to make:
        it is what the captain on the clock has to act on, and it was four
        team panels down the page. Once the draft is complete it is empty for
        the rest of the weekend, so it goes and the rosters lead.
      */}
      {draft.status !== 'COMPLETE' && (
        <PlayerPool
          pool={draft.pool}
          canPick={canPick}
          pickingFor={canPick && onTheClock ? onTheClock.team.name : null}
          pickNumber={onTheClock?.pickNumber ?? null}
        />
      )}

      <section className="flex flex-col gap-3">
        <SectionHeading title="Rosters" />
        <ul className="flex flex-col gap-3">
          {draft.teams.map((team) => (
            <li key={team.id} className="card-quiet">
              {/* The whole header is the link, so the target is the row, not the word. */}
              <Link href={`/teams/${team.id}`} className="flex min-h-11 items-center gap-3">
                <TeamMark colorHex={team.colorHex} logoUrl={team.logoUrl} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-lg font-black leading-tight underline">
                    {team.name}
                  </span>
                  <span className="block text-sm text-muted">
                    Pick {team.draftPosition} &middot; {team.roster.length} player
                    {team.roster.length === 1 ? '' : 's'}
                    {team.picksRemaining > 0 && ` · ${team.picksRemaining} to come`}
                  </span>
                </span>
              </Link>
              <ol className="mt-1 flex flex-col">
                {team.roster.map((player) => (
                  <li key={player.id} className="border-t border-rule">
                    {/*
                      Through to the full card. SPEC.md §5.3 puts scouting
                      ratings on the pool cards, but the pool empties at the
                      last pick and the profiles were then unreachable for the
                      rest of the weekend.

                      A full-width row at 44px (SPEC.md §11). These were bare
                      words 20px tall, stacked two pixels apart — seventeen of
                      them — so a tap landed on the neighbour as often as not.
                    */}
                    <Link
                      href={`/players/${player.id}`}
                      className="flex min-h-11 items-center justify-between gap-3 text-base"
                    >
                      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="underline">{player.fullName}</span>
                        {player.isCaptain && <span className="chip chip-quiet">Captain</span>}
                        {player.isMisterIrrelevant && (
                          <span className="chip chip-amber">Mister Irrelevant</span>
                        )}
                      </span>
                      {player.draftPickNumber && (
                        <span className="shrink-0 tabular-nums text-muted">
                          #{player.draftPickNumber}
                        </span>
                      )}
                    </Link>
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ul>
      </section>

      {draft.history.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionHeading title="Pick history" />
          <ol className="flex flex-col">
            {draft.history.map((entry) => (
              <li key={entry.pickNumber} className="border-b border-rule">
                <Link
                  href={`/players/${entry.player.id}`}
                  className="flex min-h-11 items-center justify-between gap-3 py-1 text-base"
                >
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-black tabular-nums">#{entry.pickNumber}</span>
                    <span className="underline">{entry.player.fullName}</span>
                    {entry.player.isMisterIrrelevant && (
                      <span className="chip chip-amber">Mister Irrelevant</span>
                    )}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5 text-muted">
                    <span
                      aria-hidden
                      className="swatch"
                      style={{ backgroundColor: entry.teamColor }}
                    />
                    {entry.teamName}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )}
    </main>
  );
}
