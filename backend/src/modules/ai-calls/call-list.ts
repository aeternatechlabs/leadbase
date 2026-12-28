import { parse } from "csv-parse/sync";
import { aiCallLanguages } from "@leadbase/shared";
import { readSheet } from "read-excel-file/node";
import { AppError } from "../../lib/errors.js";

// Reads an uploaded call list (CSV or XLSX, §11.3 step 1) into plain rows. Only the phone column
// is required; name and language are optional and fall back to the matched contact.

export const MAX_CALL_LIST_ROWS = 1000;

export type CallListRow = { row: number; phone: string; name: string; language: string };

const HEADERS = {
  phone: ["phone", "mobile", "phone number", "mobile number", "number", "e164"],
  name: ["name", "full name", "contact name"],
  language: ["language", "lang"],
} as const;

const LANGUAGE_NAMES = new Map(
  Object.entries(aiCallLanguages).flatMap(([code, name]) => [
    [code, code],
    [name.toLowerCase(), code],
  ]),
);

function column(headers: string[], key: keyof typeof HEADERS): number {
  const names: readonly string[] = HEADERS[key];
  return headers.findIndex((h) => names.includes(h.trim().toLowerCase()));
}

const cellText = (v: unknown): string => {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString();
  // Spreadsheets often store a phone number as a number; keep every digit.
  if (typeof v === "number") return Number.isInteger(v) ? v.toFixed(0) : String(v);
  if (typeof v === "string") return v.trim();
  if (typeof v === "boolean") return String(v);
  return "";
};

/** The rows of a CSV or XLSX file, with the 1-based data row number for the report. */
export async function readCallList(input: {
  fileName: string;
  /** CSV text, or base64 of the XLSX file */
  content: string;
}): Promise<CallListRow[]> {
  const isXlsx = /\.xlsx$/i.test(input.fileName);
  let records: unknown[][];
  try {
    if (isXlsx) {
      const bytes = Buffer.from(input.content, "base64");
      records = await readSheet(bytes);
    } else {
      records = parse(input.content, {
        bom: true,
        skip_empty_lines: true,
        relax_column_count: true,
        trim: true,
      });
    }
  } catch {
    throw new AppError(
      "validation_failed",
      isXlsx ? "The file is not a readable XLSX workbook." : "The file is not valid CSV.",
    );
  }
  const [header, ...data] = records;
  if (!header) throw new AppError("validation_failed", "The file is empty.");
  const headers = header.map(cellText);
  const phone = column(headers, "phone");
  if (phone < 0) throw new AppError("validation_failed", "Add a column named phone or mobile.");
  const rows = data.filter((r) => r.some((c) => cellText(c) !== ""));
  if (rows.length === 0) throw new AppError("validation_failed", "The file has no rows.");
  if (rows.length > MAX_CALL_LIST_ROWS)
    throw new AppError(
      "validation_failed",
      `Up to ${String(MAX_CALL_LIST_ROWS)} rows per call list; split the file.`,
    );
  const name = column(headers, "name");
  const language = column(headers, "language");
  return rows.map((r, i) => ({
    row: i + 1,
    phone: cellText(r[phone]),
    name: name >= 0 ? cellText(r[name]) : "",
    language:
      language >= 0
        ? (LANGUAGE_NAMES.get(cellText(r[language]).toLowerCase()) ??
          cellText(r[language]).slice(0, 40))
        : "",
  }));
}
