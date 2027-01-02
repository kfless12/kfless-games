import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { parseRosterCsv } from './roster-file';
import { validateRoster } from './seed-validate';

const example = readFileSync(new URL('./roster-example.csv', import.meta.url), 'utf8');
const HEADER = 'full_name,email,nickname,captain,admin,team_name,team_color,pick_order';

describe('parseRosterCsv', () => {
  it('reads the example into a roster the seed accepts', () => {
    const { players, teams, problems } = parseRosterCsv(example);
    assert.deepEqual(problems, []);
    assert.deepEqual(validateRoster(players, teams), []);
    assert.deepEqual(teams[1], {
      name: 'Team Two',
      colorHex: '#1d4ed8',
      captainEmail: 'captain2@example.com',
      draftPosition: 2,
    });
    assert.deepEqual(
      players.filter((p) => p.isAdmin).map((p) => p.email),
      ['captain1@example.com'],
    );
  });

  it('reads what Excel writes: BOM, CRLF, quotes, and trailing blank rows', () => {
    const { players, problems } = parseRosterCsv(
      `\uFEFF${HEADER}\r\n"Five, Jr.",P5@Example.com,"The ""Wall""",no,,,,\r\n,,,,,,,\r\n`,
    );
    assert.deepEqual(problems, []);
    assert.deepEqual(players, [
      {
        fullName: 'Five, Jr.',
        email: 'p5@example.com',
        nickname: 'The "Wall"',
        isCaptain: false,
        isAdmin: false,
      },
    ]);
  });

  it('finds columns by name, not position', () => {
    const { players } = parseRosterCsv(
      'email,full_name,admin,captain,nickname,team_name,team_color,pick_order\np5@example.com,Player Five,,,,,,',
    );
    assert.equal(players[0].fullName, 'Player Five');
    assert.equal(players[0].email, 'p5@example.com');
  });

  it('reports a mistake by line, without quoting who it is about', () => {
    const cases: [string, RegExp][] = [
      ['Player Five,p5@example.com,,maybe,,,,', /line 2: captain must be/],
      ['Player Five,p5@example.com,,,,Team Five,,', /line 2: team details/],
      ['Five, Jr.,p5@example.com,,,,,,', /line 2: too many cells/],
      ['"Player Five,p5@example.com,,,,,,', /never closed/],
    ];
    for (const [row, expected] of cases) {
      const { problems } = parseRosterCsv(`${HEADER}\n${row}`);
      assert.equal(problems.length, 1, `${row} gave: ${problems.join(' | ')}`);
      assert.match(problems[0], expected);
      assert.doesNotMatch(problems[0], /Five|p5@/);
    }
  });

  it('refuses a file without the header', () => {
    const { players, problems } = parseRosterCsv('Player Five,p5@example.com,,,,,,');
    assert.equal(players.length, 0);
    assert.match(problems[0], /missing: full_name/);
  });
});

describe('the real roster stays out of git', () => {
  // The repository is public. Losing this ignore rule is one `git add -A` away
  // from publishing 17 people's names and emails.
  it('ignores a roster file wherever it is put, and not the example', () => {
    const paths = ['roster.csv', 'Roster (1).csv', 'scripts/real-roster.csv', 'scripts/roster-example.csv'];
    const ignored = execFileSync('git', ['check-ignore', '--no-index', ...paths], { encoding: 'utf8' });
    assert.deepEqual(ignored.trim().split('\n'), paths.slice(0, 3));
  });
});
