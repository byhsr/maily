import * as XLSX from "xlsx";
import { upsertLeads } from "./api";
import { isValidEmail, missingVariables } from "./logic";

/** Which sheet column feeds which identity field. Every other column stays available to a
 *  message as a `{{variable}}`, so only the fields a send must address are mapped. */
export type LeadMapping = {
  email?: string;
  first_name?: string;
  last_name?: string;
  company?: string;
  title?: string;
};

/** A header reduced to letters and digits, so "Work E-mail", "work_email" and "WorkEmail"
 *  are all one word and one comparison can see them as the same column. */
export function headerKey(header: string): string {
  return header.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** The spellings an email column is known by, best first. A header that merely contains
 *  "email" (work email, billing email, e-mail…) is scored below these but still found. */
const EMAIL_ALIASES = [
  "email",
  "emails",
  "emailaddress",
  "emailaddr",
  "emailid",
  "workemail",
  "workmail",
  "businessemail",
  "contactemail",
  "primaryemail",
  "useremail",
  "mail",
];

/** How likely a header names the email column: higher is better, 0 means it is not one. */
export function emailScore(header: string): number {
  const key = headerKey(header);
  if (!key) return 0;
  const exact = EMAIL_ALIASES.indexOf(key);
  if (exact >= 0) return 100 - exact;
  if (key.startsWith("email")) return 80;
  if (key.endsWith("email")) return 70;
  if (key.includes("email")) return 60;
  return 0;
}

/** A header that carries a lead's written email: `email_1`, `Email 2`, `EMAIL3`. The number
 *  is the column's place in the sequence: 1 is the first email, 2 the first follow-up. */
const SEQUENCE_HEADER = /^email(\d+)$/;

/** The best email column a set of headers offers, or undefined when none looks like one. The
 *  written-email columns (`email_1`, `email_2`…) are not addresses, so they are skipped. */
export function detectEmailField(headers: string[]): string | undefined {
  let best: string | undefined;
  let score = 0;
  for (const header of headers) {
    if (SEQUENCE_HEADER.test(headerKey(header))) continue;
    const value = emailScore(header);
    if (value > score) {
      score = value;
      best = header;
    }
  }
  return best;
}

/** Every written-email column, in sequence order. `email_1` is the first email, `email_2` the
 *  first follow-up, and so on. */
export function detectSequenceHeaders(headers: string[]): SequenceHeader[] {
  const found = new Map<number, string>();
  for (const header of headers) {
    const match = SEQUENCE_HEADER.exec(headerKey(header));
    if (!match) continue;
    const index = Number(match[1]);
    if (index < 1 || found.has(index)) continue;
    found.set(index, header);
  }
  return [...found.entries()]
    .sort(([one], [two]) => one - two)
    .map(([sourceIndex, header]) => ({ sourceIndex, header }));
}

export type SequenceHeader = { sourceIndex: number; header: string };

/** Every value a message may interpolate for one row: the raw columns by their own names,
 *  then the mapped identity fields under the names the sender knows them by. Mirrors the
 *  backend's `lead_lookup`, so a preview and a send resolve the same key to the same text. */
export function rowValues(
  record: Record<string, unknown>,
  mapping: LeadMapping
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value === null || value === undefined) continue;
    values[key] = String(value);
  }
  for (const field of ["email", "first_name", "last_name", "company", "title"] as const) {
    const column = mapping[field];
    if (column) values[field] = String(record[column] ?? "");
  }
  return values;
}

export type SequenceRowProblem = { row: number; email: string; reason: string };

/** Rows whose address cannot be used at all. A blank or unresolved email body is not a row
 *  problem — that step is skipped for the lead — so only the address can drop a row. */
export function validateSequenceRows(
  records: Record<string, unknown>[],
  _sequence: SequenceHeader[],
  mapping: LeadMapping
): SequenceRowProblem[] {
  const problems: SequenceRowProblem[] = [];
  records.forEach((record, index) => {
    const row = index + 2;
    const email = mapping.email ? String(record[mapping.email] ?? "").trim() : "";
    if (!isValidEmail(email)) {
      problems.push({ row, email, reason: "not an email address" });
    }
  });
  return problems;
}

export type SequenceStepProblem = {
  row: number;
  email: string;
  sourceIndex: number;
  reason: string;
};

/** Cells that will not become a step for their lead: blank, or still asking for a variable
 *  with no value. The lead still imports; only these steps are left out. */
export function sequenceStepProblems(
  records: Record<string, unknown>[],
  sequence: SequenceHeader[],
  mapping: LeadMapping
): SequenceStepProblem[] {
  const problems: SequenceStepProblem[] = [];
  records.forEach((record, index) => {
    const row = index + 2;
    const email = mapping.email ? String(record[mapping.email] ?? "").trim() : "";
    if (!isValidEmail(email)) return;
    const values = rowValues(record, mapping);
    for (const step of sequence) {
      const body = String(record[step.header] ?? "").trim();
      if (!body) {
        problems.push({ row, email, sourceIndex: step.sourceIndex, reason: "empty" });
        continue;
      }
      const missing = missingVariables(body, values);
      if (missing.length) {
        problems.push({
          row,
          email,
          sourceIndex: step.sourceIndex,
          reason: `uses ${missing.map((key) => `{{${key}}}`).join(", ")} with no value`,
        });
      }
    }
  });
  return problems;
}

/** The other identity fields' usual spellings, compared after `headerKey`. */
const FIELD_ALIASES: Record<Exclude<keyof LeadMapping, "email">, string[]> = {
  first_name: ["firstname", "first", "givenname", "fname", "forename"],
  last_name: ["lastname", "last", "surname", "familyname", "lname"],
  company: ["company", "companyname", "organization", "organisation", "org", "employer", "accountname", "business"],
  title: ["title", "jobtitle", "role", "position", "jobrole", "designation"],
};

/** CSV bytes as text: UTF-8 when they are valid UTF-8 (Excel's "CSV UTF-8"), else the
 *  Windows-1252 a plain "CSV" export writes. A BOM is dropped by the UTF-8 decoder. */
function decodeCsv(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** The header row, so a mapping step can offer the sheet's own columns. */
export async function readSheet(
  file: File
): Promise<{ headers: string[]; records: Record<string, unknown>[] }> {
  const raw = await file.arrayBuffer();
  // A spreadsheet is a zip/OLE binary; everything else is text. Handing SheetJS the raw
  // bytes of a CSV made it guess Windows-1252, which turned “it’s” into “itâ€™s”. Decoding
  // the text first — UTF-8, else Windows-1252 — keeps the quotes and accents intact.
  const binary = /\.(xlsx|xls)$/i.test(file.name);
  const book = binary
    ? XLSX.read(raw, { type: "array" })
    : XLSX.read(decodeCsv(new Uint8Array(raw)), { type: "string" });
  const first = book.Sheets[book.SheetNames[0]];
  const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(first, { defval: "" });
  const headers = records.length ? Object.keys(records[0] as object) : [];
  return { headers, records };
}

/** The column each identity field should read. The email column is whichever header looks
 *  most like an address; the rest match their usual spellings, whitespace and case ignored. */
export function detectMapping(headers: string[]): LeadMapping {
  const found: LeadMapping = {};
  const email = detectEmailField(headers);
  if (email) found.email = email;
  for (const field of Object.keys(FIELD_ALIASES) as Exclude<keyof LeadMapping, "email">[]) {
    const aliases = FIELD_ALIASES[field];
    const hit = headers.find((header) => aliases.includes(headerKey(header)));
    if (hit) found[field] = hit;
  }
  return found;
}

/** Maps sheet rows to leads: the mapped columns are lifted, and the whole row is kept so
 *  any header becomes a `{{variable}}` at send time. Rows with no email are dropped. */
export function mapRowsWith(
  records: Record<string, unknown>[],
  listName: string,
  mapping: LeadMapping
) {
  const at = (row: Record<string, unknown>, field: keyof LeadMapping) => {
    const column = mapping[field];
    return column ? String(row[column] ?? "") : "";
  };
  return records
    .map((row) => ({
      email: at(row, "email").trim(),
      first_name: at(row, "first_name"),
      last_name: at(row, "last_name"),
      company: at(row, "company"),
      title: at(row, "title"),
      list_name: listName,
      // The whole file arrives together, so these are a list rather than a crowd of
      // individuals: the Leads page shows the list and its count.
      source: "import",
      custom_fields: row,
    }))
    .filter((row) => row.email);
}

/** Imports an already-parsed sheet into one named list under the given mapping. */
export const importMapped = (
  records: Record<string, unknown>[],
  listName: string,
  mapping: LeadMapping
): Promise<number> => upsertLeads(mapRowsWith(records, listName, mapping));

/** Reads a CSV/XLSX file and upserts its rows into one named list. Returns the row count. */
export async function importLeads(file: File, listName: string): Promise<number> {
  const { headers, records } = await readSheet(file);
  return importMapped(records, listName, detectMapping(headers));
}
