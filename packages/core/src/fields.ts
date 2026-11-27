import { z } from "zod";
import type { DocumentType } from "./enums.js";

/** Value types a field can have; each has a format check in validateItem. */
export const fieldTypeSchema = z.enum(["string", "date", "money", "percent", "number"]);
/** One of "string" | "date" | "money" | "percent" | "number". */
export type FieldType = z.infer<typeof fieldTypeSchema>;

/** One expected field of a document type. */
export interface FieldDef {
  readonly field: string;
  readonly type: FieldType;
}

/**
 * Expected fields per document type, in prompt order. Must equal the assignment's
 * fixtures/expected-fields.json; a core test fails if the two drift.
 */
export const FIELDS = {
  invoice: [
    { field: "invoice_number", type: "string" },
    { field: "issue_date", type: "date" },
    { field: "due_date", type: "date" },
    { field: "vendor_name", type: "string" },
    { field: "total_amount", type: "money" },
  ],
  lease: [
    { field: "tenant_name", type: "string" },
    { field: "monthly_rent", type: "money" },
    { field: "security_deposit", type: "money" },
    { field: "lease_start", type: "date" },
    { field: "term_months", type: "number" },
  ],
  market_report: [
    { field: "report_quarter", type: "string" },
    { field: "market_area", type: "string" },
    { field: "vacancy_rate", type: "percent" },
    { field: "average_rent_1br", type: "money" },
    { field: "year_over_year_rent_growth", type: "percent" },
    { field: "median_household_income", type: "money" },
  ],
} as const satisfies Record<DocumentType, readonly FieldDef[]>;

/** Literal union of the field names of one document type, or of all types by default. */
export type FieldName<T extends DocumentType = DocumentType> = (typeof FIELDS)[T][number]["field"];

/** Expected fields of a document type, with literal field names and types. */
export function getFields<T extends DocumentType>(type: T): (typeof FIELDS)[T] {
  return FIELDS[type];
}
