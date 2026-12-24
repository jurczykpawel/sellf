/** Quote, escape, and prefix-guard a CSV cell — Excel/Sheets evaluate `"=cmd()"` from CSV so quoting alone is not enough. */
export function csvField(field: unknown): string {
  const str = String(field ?? '');
  // A spreadsheet that splits on semicolons, tabs or lines starts a new cell inside the value.
  const lead = /^\s*/.exec(str)![0];
  const rest = str.slice(lead.length).replace(/([;\t\r\n][\s"]*)(?=[=+\-@])/g, "$1'");
  const prefixed = `${/^[=+\-@]/.test(rest) ? "'" : ''}${lead}${rest}`;
  return `"${prefixed.replace(/"/g, '""')}"`;
}

/** Join one row into a CSV line. */
export function csvRow(values: readonly unknown[]): string {
  return values.map(csvField).join(',');
}

/** Build a complete CSV document from headers + rows. */
export function buildCsv(headers: readonly string[], rows: readonly (readonly unknown[])[]): string {
  return [csvRow(headers), ...rows.map(csvRow)].join('\n');
}
