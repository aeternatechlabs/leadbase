/**
 * One CSV cell. Quotes everything and neutralises spreadsheet formulas (CSV injection): a cell
 * that starts with = + - @ or a control character is prefixed with an apostrophe.
 */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Rows to CSV text with CRLF line endings, every cell escaped. */
export function toCsv(rows: string[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}
