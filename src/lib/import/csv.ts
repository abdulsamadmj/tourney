/**
 * RFC 4180 CSV: parse and write. Pure (no DOM), shared by the admin import screens, the
 * Worker import validation tests and the invite-link export.
 *
 * Parsing accepts: a UTF-8 BOM, CRLF / LF / CR line ends, quoted fields with commas, line
 * breaks and doubled quotes (""), a trailing line break, and blank lines (skipped).
 * Malformed quoting (a quote inside an unquoted field, text after a closing quote, an
 * unterminated quote) is reported with its line number instead of guessed at.
 */

export interface CsvParseResult {
  rows: string[][];
  /** 1-based source line where each row starts (for error messages). */
  lines: number[];
  errors: string[];
}

export function parseCsv(input: string): CsvParseResult {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  const lines: number[] = [];
  const errors: string[] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false; // inside a quoted field
  let wasQuoted = false; // current field started with a quote
  let afterQuote = false; // just closed a quoted field
  let line = 1;
  let rowLine = 1;

  const endField = () => {
    row.push(wasQuoted ? field : field.trim());
    field = '';
    wasQuoted = false;
    afterQuote = false;
  };
  const endRow = () => {
    endField();
    if (!(row.length === 1 && row[0] === '' )) {
      rows.push(row);
      lines.push(rowLine);
    }
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else {
        if (ch === '\n' || (ch === '\r' && text[i + 1] !== '\n')) line++;
        field += ch;
      }
      continue;
    }
    if (ch === ',') {
      endField();
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
      line++;
      rowLine = line;
    } else if (ch === '"') {
      if (field.trim() === '' && !wasQuoted && !afterQuote) {
        field = '';
        quoted = true;
        wasQuoted = true;
      } else {
        errors.push(`Line ${line}: unexpected quote inside a field (wrap the whole field in quotes and double any quotes inside it)`);
        field += ch;
      }
    } else if (afterQuote) {
      if (ch !== ' ' && ch !== '\t') {
        errors.push(`Line ${line}: text after a closing quote`);
        field += ch;
      }
    } else {
      field += ch;
    }
  }
  if (quoted) errors.push(`Line ${rowLine}: a quoted field is never closed`);
  if (field !== '' || row.length > 0 || wasQuoted) endRow();
  return { rows, lines, errors };
}

/** Normalise a header cell: "Captain Email " -> "captain_email". */
export const normalizeHeader = (h: string) =>
  h
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

export interface CsvRecord {
  /** 1-based line in the file. */
  line: number;
  values: Record<string, string>;
}

/** Parse CSV text into records keyed by normalised header. */
export function parseCsvRecords(input: string): { headers: string[]; records: CsvRecord[]; errors: string[] } {
  const { rows, lines, errors } = parseCsv(input);
  if (!rows.length) return { headers: [], records: [], errors: [...errors, 'The file is empty.'] };
  const headers = rows[0].map(normalizeHeader);
  const records: CsvRecord[] = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    if (cells.every(c => c === '')) continue;
    if (cells.length > headers.length && cells.slice(headers.length).some(c => c !== '')) {
      errors.push(`Line ${lines[r]}: ${cells.length} cells but only ${headers.length} column headers`);
    }
    const values: Record<string, string> = {};
    headers.forEach((h, i) => {
      if (h) values[h] = cells[i] ?? '';
    });
    records.push({ line: lines[r], values });
  }
  return { headers, records, errors };
}

/** One CSV cell: quoted when it holds a comma, quote, line break or edge spaces. */
function cell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  // Neutralise spreadsheet formulas (CSV injection) in values we export.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\r\n]|^\s|\s$/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Rows to CSV text (CRLF line ends, as RFC 4180 specifies). */
export function toCsv(headers: string[], rows: Array<Record<string, unknown>>): string {
  return [headers.join(','), ...rows.map(r => headers.map(h => cell(r[h])).join(','))].join('\r\n') + '\r\n';
}
