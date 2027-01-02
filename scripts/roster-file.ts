import type { SeedPlayer, SeedTeam } from './seed-data';

/*
 * Reads the real roster from a CSV, so 17 people's names and emails never have
 * to be typed into a file this public repository tracks. scripts/seed.ts uses
 * it when ROSTER_FILE is set; *roster*.csv is gitignored.
 *
 * One row per player. A captain's row also carries their team. The shape is
 * scripts/roster-example.csv.
 *
 * This only parses. Whether the roster makes sense (17 players, 4 captains,
 * one admin…) is validateRoster's job. Problems name a line number and never
 * quote a name or an email, so the output is safe to paste somewhere.
 */

const COLUMNS = [
  'full_name',
  'email',
  'nickname',
  'captain',
  'admin',
  'team_name',
  'team_color',
  'pick_order',
] as const;

type Column = (typeof COLUMNS)[number];

export type ParsedRoster = { players: SeedPlayer[]; teams: SeedTeam[]; problems: string[] };

type CsvRow = { line: number; cells: string[] };

/** RFC 4180 CSV: quoted cells may hold commas, line breaks and "" for a quote. */
function readCsv(text: string): { rows: CsvRow[]; unclosedQuote: boolean } {
  const rows: CsvRow[] = [];
  let line = 1;
  let row: CsvRow = { line, cells: [] };
  let cell = '';
  let quoted = false;

  const endRow = () => {
    row.cells.push(cell.trim());
    cell = '';
    if (row.cells.some((value) => value !== '')) rows.push(row);
  };

  // Excel starts a UTF-8 CSV with a byte-order mark and ends lines with \r\n.
  const input = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (char === '\n') line += 1;

    if (quoted) {
      if (char !== '"') cell += char;
      else if (input[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (char === ',') {
      row.cells.push(cell.trim());
      cell = '';
    } else if (char === '\n') {
      endRow();
      row = { line, cells: [] };
    } else cell += char;
  }
  endRow();

  return { rows, unclosedQuote: quoted };
}

export function parseRosterCsv(text: string): ParsedRoster {
  const players: SeedPlayer[] = [];
  const teams: SeedTeam[] = [];
  const problems: string[] = [];
  const result = { players, teams, problems };

  const { rows, unclosedQuote } = readCsv(text);
  if (unclosedQuote) {
    problems.push('a quoted cell is never closed');
    return result;
  }

  const header = (rows[0]?.cells ?? []).map((name) => name.toLowerCase());
  const missing = COLUMNS.filter((column) => !header.includes(column));
  if (missing.length > 0) {
    problems.push(`the first line must name the columns; missing: ${missing.join(', ')}`);
    return result;
  }

  for (const { line, cells } of rows.slice(1)) {
    const get = (column: Column) => cells[header.indexOf(column)] ?? '';
    const flag = (column: 'captain' | 'admin') => {
      const value = get(column).toLowerCase();
      if (value !== '' && value !== 'yes' && value !== 'no') {
        problems.push(`line ${line}: ${column} must be yes, no or blank`);
      }
      return value === 'yes';
    };

    // An unquoted comma in a name shifts every later cell along by one.
    if (cells.length > header.length) {
      problems.push(`line ${line}: too many cells; put quotes around a value with a comma in it`);
      continue;
    }

    const email = get('email').toLowerCase();
    const isCaptain = flag('captain');
    players.push({
      fullName: get('full_name'),
      nickname: get('nickname') || undefined,
      email,
      isCaptain,
      isAdmin: flag('admin'),
    });

    if (isCaptain) {
      teams.push({
        name: get('team_name'),
        colorHex: get('team_color'),
        captainEmail: email,
        draftPosition: Number(get('pick_order')),
      });
    } else if (get('team_name') || get('team_color') || get('pick_order')) {
      problems.push(`line ${line}: team details belong on a captain's row`);
    }
  }

  return result;
}
