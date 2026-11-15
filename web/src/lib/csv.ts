// A small CSV reader for the company data page: commas, quoted fields with
// doubled quotes, CRLF or LF. Each data row keeps its line number in the file
// ("row"), so a team's citation finance_bank:12 is line 12 in the founder's
// spreadsheet.

export const MAX_ROWS = 2000;

export type Table = { columns: string[]; rows: Record<string, string | number>[] };

function records(text: string): string[][] {
  const out: string[][] = [];
  let field = "";
  let record: string[] = [];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === ",") {
      record.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      record.push(field);
      out.push(record);
      record = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || record.length) {
    record.push(field);
    out.push(record);
  }
  return out;
}

/** Column names as safe keys: lowercase, underscores, unique. */
function keys(header: string[]): string[] {
  const seen = new Set<string>();
  return header.map((h, n) => {
    let key = h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || `column_${n + 1}`;
    if (key === "row") key = "row_in_file";
    while (seen.has(key)) key += "_";
    seen.add(key);
    return key;
  });
}

export function parseCsv(text: string): Table {
  const all = records(text.replace(/^﻿/, ""));
  const header = all.shift();
  if (!header || header.every((h) => !h.trim())) throw new Error("The file has no header row.");
  const columns = keys(header);
  const rows: Table["rows"] = [];
  all.forEach((values, n) => {
    if (values.every((v) => !v.trim())) return;
    const row: Record<string, string | number> = { row: n + 2 };
    columns.forEach((key, i) => (row[key] = (values[i] ?? "").trim()));
    rows.push(row);
  });
  if (!rows.length) throw new Error("The file has a header but no rows.");
  if (rows.length > MAX_ROWS) throw new Error(`The file has ${rows.length} rows; at most ${MAX_ROWS}. Split it by year.`);
  return { columns, rows };
}

/** A dataset name the teams can cite: lowercase letters, digits, underscores. */
export function datasetName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 40);
}
