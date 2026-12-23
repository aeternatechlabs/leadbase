import { parse } from "csv-parse/sync";
import { readSheet } from "read-excel-file/node";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import { toE164 } from "../../lib/phone.js";

export const prospectUploadSchema = z.object({
  fileName: z
    .string()
    .max(255)
    .regex(/\.(csv|xlsx)$/i, "Choose a CSV or XLSX file."),
  content: z.string().min(1).max(10_000_000),
  businessLineId: z.string().min(1).max(64),
  teamId: z.string().min(1).max(64).optional(),
  assignment: z.enum(["pool", "round_robin", "single"]),
  agentId: z.string().min(1).max(64).optional(),
  workDay: z.union([z.iso.date(), z.literal("next")]).optional(),
  requestKey: z.uuid().optional(),
});

const textOf = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value)
    ? value.toFixed(0)
    : typeof value === "string"
      ? value.trim()
      : "";

const headerKey = (value: unknown) =>
  textOf(value)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
const phoneHeader =
  /^(?:e164|number|telephone|tel|whatsapp(?:number)?|contact(?:number|numbers|no)\d*|(?:company|contact|business|personal|work|primary|secondary|direct)?(?:phones?|mobiles?|telephone|tel)(?:number|numbers|unformatted|raw|e164|no)?\d*)$/;

export async function readProspectUpload(input: { fileName: string; content: string }) {
  let records: unknown[][];
  try {
    records = /\.xlsx$/i.test(input.fileName)
      ? await readSheet(Buffer.from(input.content, "base64"))
      : parse(input.content, {
          bom: true,
          skip_empty_lines: true,
          relax_column_count: true,
          trim: true,
        });
  } catch {
    throw new AppError(
      "validation_failed",
      "The file could not be read. Choose a valid CSV or XLSX file.",
    );
  }
  const [header, ...data] = records;
  if (!header) throw new AppError("validation_failed", "The file is empty.");
  const headers = header.map(headerKey);
  const phoneColumns = headers.flatMap((key, index) =>
    phoneHeader.test(key) || key === "contactnumber" ? [index] : [],
  );
  if (!phoneColumns.length)
    throw new AppError("validation_failed", "Include a phone, mobile or contact number column.");
  const dataRows = data.filter((row) => row.some((cell) => textOf(cell)));
  if (dataRows.length > 10000)
    throw new AppError("validation_failed", "Upload up to 10,000 rows per file.");
  const value = (row: unknown[], aliases: string[]) => {
    for (const alias of aliases) {
      const cell = textOf(row[headers.indexOf(alias)]);
      if (cell) return cell;
    }
    return "";
  };
  let invalid = 0;
  const rows = [];
  for (const row of dataRows) {
    const phone = phoneColumns
      .flatMap((index) =>
        textOf(row[index])
          .replaceAll("[", "")
          .replaceAll("]", "")
          .replaceAll('"', "")
          .split(/[;,/\n]/),
      )
      .map((raw) => ({ raw, e164: toE164(raw) }))
      .find((candidate) => candidate.e164 !== null);
    if (!phone?.e164) {
      invalid++;
      continue;
    }
    const website = value(row, ["website", "companywebsite", "companydomain", "domain"]);
    rows.push({
      e164: phone.e164,
      phoneRaw: phone.raw.slice(0, 40),
      name: (
        value(row, [
          "companyname",
          "businessname",
          "business",
          "title",
          "company",
          "name",
          "fullname",
          "contactname",
        ]) || phone.e164
      ).slice(0, 200),
      contactName: value(row, ["contactname", "fullname", "personname"]).slice(0, 200) || null,
      jobTitle: value(row, ["jobtitle", "role"]).slice(0, 120) || null,
      website: website.slice(0, 500) || null,
      city: value(row, ["companycity", "city", "businesscity"]).slice(0, 120) || null,
      state: value(row, ["companystate", "state", "region", "companyregion"]).slice(0, 120) || null,
      address: value(row, ["address", "companyaddress"]).slice(0, 300) || null,
      category:
        value(row, ["category", "categoryname", "industry", "companyindustry"]).slice(0, 120) ||
        null,
    });
  }
  return {
    total: dataRows.length,
    invalid,
    rows,
    phoneColumns: phoneColumns.map((index) => textOf(header[index])),
  };
}
