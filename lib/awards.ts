import { isDecided, winnerAndLoser, type MatchFact } from '@/lib/match-facts';
import {
  gamesPlayed,
  scoutingVerdict,
  VERDICT_MIN_GAMES,
  winPercent,
  type PlayerRecord,
} from '@/lib/records';

/*
 * Awards night — SPEC.md §17.6. Superlatives worked out from what actually
 * happened: who won most, who was a steal on draft night and who was not, how
 * the last pick got on, and whose card was furthest from the truth.
 *
 * For the closing ceremony and nothing else. Every award is derived on read
 * from results, the draft order and the self-reported ratings; none of them is
 * stored, and none of them is an input to scoring, seeding or matchmaking
 * (CLAUDE.md invariant 7). Correct a result and the awards follow.
 *
 * Every rule here is one a person could apply with a pencil, ties included,
 * because an award nobody can explain starts an argument instead of ending one.
 */

export type AwardPlayer = {
  id: string;
  fullName: string;
  isCaptain: boolean;
  /** 1-13, null for captains and anyone undrafted. */
  draftPickNumber: number | null;
  isMisterIrrelevant: boolean;
  /** lib/profile.ts overallRating(): the mean of the ratings on the card. */
  overall: number | null;
};

export type PlayerAward = {
  kind: 'PLAYER';
  key: 'MVP' | 'DRAFT_STEAL' | 'DRAFT_BUST' | 'MISTER_IRRELEVANT' | 'OVERSOLD' | 'SANDBAGGER';
  title: string;
  /** One line on what earned it. */
  citation: string;
  /** More than one only for the MVP, which is shared when records are identical. */
  playerIds: string[];
};

export type MatchAward = {
  kind: 'MATCH';
  key: 'BLOWOUT' | 'NAIL_BITER';
  title: string;
  citation: string;
  gameId: string;
  matchId: string;
};

export type Award = PlayerAward | MatchAward;

const NO_RECORD: PlayerRecord = { wins: 0, losses: 0 };

function tally(record: PlayerRecord): string {
  const played = gamesPlayed(record);
  return `won ${record.wins} of ${played} (${winPercent(record) ?? 0}%)`;
}

/** The first of a list under a comparator, or null when the list is empty. */
function best<T>(items: T[], compare: (a: T, b: T) => number): T | null {
  return items.length === 0 ? null : [...items].sort(compare)[0];
}

export function computeAwards(input: {
  players: AwardPlayer[];
  records: Map<string, PlayerRecord>;
  facts: MatchFact[];
}): Award[] {
  const { players, facts } = input;
  const recordOf = (player: AwardPlayer) => input.records.get(player.id) ?? NO_RECORD;
  const percentOf = (player: AwardPlayer) => winPercent(recordOf(player)) ?? 0;
  const byName = (a: AwardPlayer, b: AwardPlayer) =>
    a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id);

  const awards: Award[] = [];

  // --- MVP: most wins, then the better percentage. Identical records share it.
  const winners = players.filter((player) => recordOf(player).wins > 0);
  const top = best(
    winners,
    (a, b) => recordOf(b).wins - recordOf(a).wins || recordOf(a).losses - recordOf(b).losses,
  );
  if (top) {
    const record = recordOf(top);
    const sharing = winners
      .filter((player) => {
        const other = recordOf(player);
        return other.wins === record.wins && other.losses === record.losses;
      })
      .sort(byName);

    awards.push({
      kind: 'PLAYER',
      key: 'MVP',
      title: sharing.length > 1 ? 'Most valuable players' : 'Most valuable player',
      citation: `Most wins of anyone: ${tally(record)}.`,
      playerIds: sharing.map((player) => player.id),
    });
  }

  // --- The draft, judged in hindsight. Thirteen picks: 1-6 are the first half.
  const drafted = players.filter((player) => player.draftPickNumber !== null);
  const totalPicks = drafted.length;
  const firstHalf = Math.floor(totalPicks / 2);
  const enoughGames = (player: AwardPlayer) => gamesPlayed(recordOf(player)) >= VERDICT_MIN_GAMES;

  const steal = best(
    drafted.filter(
      (player) => player.draftPickNumber! > firstHalf && enoughGames(player) && percentOf(player) >= 50,
    ),
    (a, b) =>
      percentOf(b) - percentOf(a) ||
      recordOf(b).wins - recordOf(a).wins ||
      // Level on both: the later pick was the bigger steal.
      b.draftPickNumber! - a.draftPickNumber!,
  );
  if (steal) {
    awards.push({
      kind: 'PLAYER',
      key: 'DRAFT_STEAL',
      title: 'Steal of the draft',
      citation: `Pick ${steal.draftPickNumber} of ${totalPicks}, and ${tally(recordOf(steal))}.`,
      playerIds: [steal.id],
    });
  }

  const bust = best(
    drafted.filter(
      (player) => player.draftPickNumber! <= firstHalf && enoughGames(player) && percentOf(player) < 50,
    ),
    (a, b) =>
      percentOf(a) - percentOf(b) ||
      recordOf(b).losses - recordOf(a).losses ||
      // Level on both: the earlier pick was the bigger miss.
      a.draftPickNumber! - b.draftPickNumber!,
  );
  if (bust) {
    awards.push({
      kind: 'PLAYER',
      key: 'DRAFT_BUST',
      title: 'Bust of the draft',
      citation: `Pick ${bust.draftPickNumber} of ${totalPicks}, and ${tally(recordOf(bust))}.`,
      playerIds: [bust.id],
    });
  }

  // --- Mister Irrelevant always gets a mention. Whether it is a kind one is up to them.
  const irrelevant = players.find((player) => player.isMisterIrrelevant);
  if (irrelevant) {
    const record = recordOf(irrelevant);
    const played = gamesPlayed(record);
    const revenge = played > 0 && percentOf(irrelevant) >= 50;

    awards.push({
      kind: 'PLAYER',
      key: 'MISTER_IRRELEVANT',
      title: revenge ? 'Mister Irrelevant’s revenge' : 'Mister Irrelevant',
      citation:
        played === 0
          ? 'The last pick of the draft. Never got a match.'
          : revenge
            ? `The last pick of the draft ${tally(record)}. Somebody should have picked sooner.`
            : `The last pick of the draft ${tally(record)}. As billed.`,
      playerIds: [irrelevant.id],
    });
  }

  // --- The card against the record. lib/records.ts decides who qualifies.
  const judged = players
    .map((player) => ({ player, verdict: scoutingVerdict(player.overall, recordOf(player)) }))
    .flatMap(({ player, verdict }) =>
      verdict.kind === 'OVERSOLD' || verdict.kind === 'SANDBAGGER'
        ? [{ player, kind: verdict.kind, gap: verdict.gap, overall: verdict.overall, percent: verdict.winPercent }]
        : [],
    );

  const oversold = best(
    judged.filter((entry) => entry.kind === 'OVERSOLD'),
    (a, b) => b.gap - a.gap || b.overall - a.overall || byName(a.player, b.player),
  );
  if (oversold) {
    awards.push({
      kind: 'PLAYER',
      key: 'OVERSOLD',
      title: 'Most oversold',
      citation: `Rated ${oversold.overall} on the card. Won ${oversold.percent}% of the time.`,
      playerIds: [oversold.player.id],
    });
  }

  const sandbagger = best(
    judged.filter((entry) => entry.kind === 'SANDBAGGER'),
    (a, b) => a.gap - b.gap || a.overall - b.overall || byName(a.player, b.player),
  );
  if (sandbagger) {
    awards.push({
      kind: 'PLAYER',
      key: 'SANDBAGGER',
      title: 'Biggest sandbagger',
      citation: `Rated ${sandbagger.overall} on the card. Won ${sandbagger.percent}% of the time.`,
      playerIds: [sandbagger.player.id],
    });
  }

  // --- Matches, where somebody wrote the score down. Scores are optional (§8).
  const scored = facts.filter(isDecided).flatMap((fact) => {
    const { winner, loser } = winnerAndLoser(fact);
    if (winner.score === null || loser.score === null) return [];
    /*
     * The size of the gap, not winner minus loser. Bracket scores are not
     * checked against the winner (only a round robin's are), and some games
     * are won by the lower number — either way a signed margin goes negative
     * and a negative one is "smaller" than every real result.
     */
    return [{ fact, winner, loser, margin: Math.abs(winner.score - loser.score) }];
  });
  const newestFirst = (a: (typeof scored)[number], b: (typeof scored)[number]) =>
    (b.fact.completedAt?.getTime() ?? 0) - (a.fact.completedAt?.getTime() ?? 0) ||
    b.fact.matchId.localeCompare(a.fact.matchId);
  const line = (entry: (typeof scored)[number]) =>
    `${entry.winner.label} beat ${entry.loser.label} ${entry.winner.score}\u2013${entry.loser.score} at ${entry.fact.gameName}.`;

  const blowout = best(scored, (a, b) => b.margin - a.margin || newestFirst(a, b));
  if (blowout && blowout.margin > 0) {
    awards.push({
      kind: 'MATCH',
      key: 'BLOWOUT',
      title: 'Biggest blowout',
      citation: line(blowout),
      gameId: blowout.fact.gameId,
      matchId: blowout.fact.matchId,
    });
  }

  const closest = best(scored, (a, b) => a.margin - b.margin || newestFirst(a, b));
  // With one scored match, or every match the same margin, there is no
  // "closest" that is not also the blowout.
  if (closest && blowout && closest.margin < blowout.margin) {
    awards.push({
      kind: 'MATCH',
      key: 'NAIL_BITER',
      title: 'Closest call',
      citation: line(closest),
      gameId: closest.fact.gameId,
      matchId: closest.fact.matchId,
    });
  }

  return awards;
}
