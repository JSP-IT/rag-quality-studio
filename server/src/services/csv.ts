// CSV reading and writing (RFC 4180). Files are written in UTF-8 with a byte order mark: in English with commas and
// decimal points, in Finnish with semicolons and decimal commas. Cells that a spreadsheet would run as a formula are
// prefixed with an apostrophe.
import type { Language } from '../domain/types.ts';

export const separatorOf = (language: Language) => (language === 'fi' ? ';' : ',');

/** Protects a cell from formula injection: =, +, -, @, tab and carriage return at the start (not plain numbers). */
export function safeCell(value: string): string {
  if (/^[=+\-@\t\r]/.test(value) && !/^[-+]?\d+([.,]\d+)?$/.test(value)) return `'${value}`;
  return value;
}

function quote(value: string, sep: string): string {
  return /["\r\n]/.test(value) || value.includes(sep) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function toCsv(rows: (string | number | null)[][], language: Language): string {
  const sep = separatorOf(language);
  const lines = rows.map((row) =>
    row
      .map((cell) => {
        if (cell === null) return '';
        if (typeof cell === 'number') return quote(language === 'fi' ? String(cell).replace('.', ',') : String(cell), sep);
        return quote(safeCell(cell), sep);
      })
      .join(sep),
  );
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** Parses CSV text: the delimiter (comma, semicolon or tab) is detected from the header line. */
export function parseCsv(input: string, maxRows = 5000): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const counts = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length - 1] as const);
  const sep = counts.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else cell += c;
    } else if (c === '"' && cell === '') {
      inQuotes = true;
    } else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
      if (rows.length > maxRows + 1) throw new Error(`At most ${maxRows} rows`);
    } else {
      cell += c;
    }
  }
  if (inQuotes) throw new Error('A quoted cell is not closed');
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}
