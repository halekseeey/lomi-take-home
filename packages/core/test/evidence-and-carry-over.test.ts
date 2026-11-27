// The hallucination defence and re-review logic from PLAN.md "Evidence, gaps and carry-over",
// tested against the real parsed fixture text.
import { describe, expect, it } from "vitest";
import {
  diffAgainstPrevious,
  getFields,
  isValidFormat,
  normalize,
  validateItem,
} from "#src/index.js";
import type {
  DocumentType,
  ExtractionItem,
  FieldType,
  PreviousValue,
  ReviewState,
  ValidationResult,
} from "#src/index.js";
import { fixtureText } from "./fixture-text.js";

const invoiceV1 = fixtureText("invoice-001");
const invoiceV2 = fixtureText("invoice-001.v2");
const lease = fixtureText("lease-excerpt-001");
const marketReport = fixtureText("market-report-excerpt-001");

function item(field: string, value: string | null, evidence: string | null, notFoundReason: string | null = null): ExtractionItem {
  return { field, value, evidence, notFoundReason };
}

/** What the worker does: validate the LLM item for every expected field of the type. */
function validateAll(type: DocumentType, items: ExtractionItem[], text: string): Record<string, ValidationResult> {
  return Object.fromEntries(
    getFields(type).map(({ field, type: fieldType }) => {
      const found = items.find((i) => i.field === field) ?? item(field, null, null);
      return [field, validateItem(found, fieldType, text)];
    }),
  );
}

/** Stored values of a previous version, as the worker would load them. */
function asPrevious(results: Record<string, ValidationResult>, reviewState: ReviewState): PreviousValue[] {
  return Object.entries(results).map(([field, r]) => ({
    id: `v1-${field}`,
    field,
    value: r.kind === "value" ? r.value : null,
    evidence: r.kind === "value" ? r.evidence : null,
    reviewState,
  }));
}

function carryKinds(decisions: ReturnType<typeof diffAgainstPrevious>): Record<string, string> {
  return Object.fromEntries(Object.entries(decisions).map(([field, d]) => [field, d.carry]));
}

// Realistic temperature-0 LLM outputs. v2 deliberately quotes two unchanged facts differently
// from v1, as a second LLM run may.
const invoiceV1Items = [
  item("invoice_number", "INV-2025-0847", "Invoice Number: INV-2025-0847"),
  item("issue_date", "2025-09-14", "Issue Date: 2025-09-14"),
  item("due_date", "2025-10-14", "Due Date: 2025-10-14"),
  item("vendor_name", "Meridian Office Supplies LLC", "MERIDIAN OFFICE SUPPLIES LLC"),
  item("total_amount", "5230.29", "Total Due: $5,230.29"),
];
const invoiceV2Items = [
  item("invoice_number", "INV-2025-0847", "INV-2025-0847"),
  item("issue_date", "2025-09-14", "This revised invoice supersedes the version issued on 2025-09-14 and"),
  item("due_date", "2025-11-13", "Due Date: 2025-11-13"),
  item("vendor_name", "Meridian Office Supplies LLC", "MERIDIAN OFFICE SUPPLIES LLC"),
  item("total_amount", "6126.45", "Total Due: $6,126.45"),
];
const leaseItems = [
  item("tenant_name", "Dana Okafor", 'Residential LP ("Landlord") and Dana Okafor ("Tenant").'),
  item("monthly_rent", "2350.00", "Tenant shall pay Landlord monthly rent of $2,350.00, due on the first day of each calendar month."),
  item("security_deposit", "3525.00", "deposit with Landlord the sum of $3,525.00 as a security deposit,"),
  item("lease_start", "2025-03-01", "months, commencing on March 1, 2025 and ending on February 28, 2027,"),
  item("term_months", "24", "The initial term of this Lease shall be twenty-four (24) months,"),
];
const marketReportItems = [
  item("report_quarter", "Q3 2025", "Reporting Period: Q3 2025"),
  item("market_area", "Eastport-Harborview Submarket", "Market Area: Eastport-Harborview Submarket"),
  item("vacancy_rate", "4.2", "The overall vacancy rate declined to 4.2%, down from 4.9% in the prior quarter,"),
  item("average_rent_1br", "1985", "Average asking rent for a one-bedroom unit reached $1,985 per month,"),
  item("year_over_year_rent_growth", "3.8", "a year-over-year increase of 3.8%."),
  item("median_household_income", null, null, "The report does not mention median household income."),
];

describe("normalize", () => {
  it("collapses every whitespace run to one space and trims", () => {
    expect(normalize("  Total Due:\t\t$5,230.29\n\n next ")).toBe("Total Due: $5,230.29 next");
  });

  it("applies NFKC and straightens curly quotes", () => {
    expect(normalize("\u201CTenant\u201D\u00A0Landlord\u2019s \uFF12\uFF14")).toBe('"Tenant" Landlord\'s 24');
  });

  it("keeps case", () => {
    expect(normalize("Total Due")).not.toBe(normalize("TOTAL DUE"));
  });
});

describe("validateItem: evidence", () => {
  it("accepts a correct quote and returns the normalised value and quote", () => {
    expect(validateItem(item("total_amount", "5230.29", "Total Due: $5,230.29"), "money", invoiceV1)).toEqual({
      kind: "value",
      value: "5230.29",
      evidence: "Total Due: $5,230.29",
    });
  });

  it("accepts the same quote with different whitespace", () => {
    const result = validateItem(item("total_amount", " 5230.29 ", "Total   Due:\n  $5,230.29  "), "money", invoiceV1);
    expect(result).toEqual({ kind: "value", value: "5230.29", evidence: "Total Due: $5,230.29" });
  });

  it("accepts a quote that spans a line break in the PDF text", () => {
    const quote = "The initial term of this Lease shall be twenty-four (24) months, commencing on March 1, 2025";
    expect(lease).not.toContain(quote);
    expect(validateItem(item("term_months", "24", quote), "number", lease).kind).toBe("value");
  });

  // Whitespace is collapsed, never removed: a missing word boundary is a different quote.
  it("turns a quote that drops a space into a gap", () => {
    const withSpace = 'Residential LP ("Landlord") and Dana Okafor ("Tenant").';
    expect(validateItem(item("tenant_name", "Dana Okafor", withSpace), "string", lease).kind).toBe("value");
    expect(
      validateItem(item("tenant_name", "Dana Okafor", withSpace.replace(") and", ")and")), "string", lease),
    ).toEqual({ kind: "gap", reason: "quoted evidence does not appear in the document text" });
  });

  it("accepts Unicode spaces where the document has a space, and stores a plain space", () => {
    for (const space of ["\u00A0", "\u202F", " \u2009 "]) {
      const quote = `Residential LP ("Landlord")${space}and Dana Okafor ("Tenant").`;
      expect(validateItem(item("tenant_name", "Dana Okafor", quote), "string", lease)).toEqual({
        kind: "value",
        value: "Dana Okafor",
        evidence: 'Residential LP ("Landlord") and Dana Okafor ("Tenant").',
      });
    }
  });

  it("turns a fabricated quote into a gap", () => {
    expect(validateItem(item("total_amount", "5230.29", "Amount Paid: $5,230.29"), "money", invoiceV1)).toEqual({
      kind: "gap",
      reason: "quoted evidence does not appear in the document text",
    });
  });

  it("turns a quote with one altered digit into a gap", () => {
    expect(validateItem(item("total_amount", "5320.29", "Total Due: $5,320.29"), "money", invoiceV1)).toEqual({
      kind: "gap",
      reason: "quoted evidence does not appear in the document text",
    });
  });

  it("does not match a quote with different case", () => {
    expect(validateItem(item("total_amount", "5230.29", "TOTAL DUE: $5,230.29"), "money", invoiceV1).kind).toBe("gap");
  });

  it("turns a true quote with a made-up number into a gap", () => {
    expect(validateItem(item("total_amount", "5320.29", "Total Due: $5,230.29"), "money", invoiceV1)).toEqual({
      kind: "gap",
      reason: "value not supported by the quoted evidence",
    });
  });

  it("turns a true quote with a made-up date year or string into a gap", () => {
    const reason = "value not supported by the quoted evidence";
    expect(validateItem(item("due_date", "2024-10-14", "Due Date: 2025-10-14"), "date", invoiceV1)).toEqual({ kind: "gap", reason });
    expect(
      validateItem(item("vendor_name", "Meridian Office Depot", "MERIDIAN OFFICE SUPPLIES LLC"), "string", invoiceV1),
    ).toEqual({ kind: "gap", reason });
    expect(validateItem(item("term_months", "12", "twenty-four (24) months,"), "number", lease)).toEqual({ kind: "gap", reason });
    expect(validateItem(item("vacancy_rate", "4.5", "declined to 4.2%,"), "percent", marketReport)).toEqual({
      kind: "gap",
      reason,
    });
  });

  it("grounds money without trailing zeros and strings case-insensitively", () => {
    expect(validateItem(item("average_rent_1br", "1985.00", "reached $1,985 per month,"), "money", marketReport).kind).toBe("value");
    expect(validateItem(item("vendor_name", "Meridian Office Supplies LLC", "MERIDIAN OFFICE SUPPLIES LLC"), "string", invoiceV1).kind).toBe("value");
  });

  it("turns LLM null into a gap with its reason", () => {
    const reason = "The document does not state a purchase order number.";
    expect(validateItem(item("po_number", null, null, reason), "string", invoiceV1)).toEqual({ kind: "gap", reason });
  });

  it("uses a default reason when LLM null comes without one", () => {
    const expected = { kind: "gap", reason: "not found in document" };
    expect(validateItem(item("po_number", null, null, null), "string", invoiceV1)).toEqual(expected);
    expect(validateItem(item("po_number", null, null, "   "), "string", invoiceV1)).toEqual(expected);
  });

  it("requires a quote of at least 3 characters", () => {
    const expected = { kind: "gap", reason: "no evidence quoted" };
    expect(validateItem(item("term_months", "24", null), "number", lease)).toEqual(expected);
    expect(validateItem(item("term_months", "24", " 24 "), "number", lease)).toEqual(expected);
  });

  it("runs the checks in the order of the plan's table", () => {
    // A null value is reported before a fabricated quote.
    expect(validateItem(item("x", null, "not in the text at all", "absent"), "money", invoiceV1)).toEqual({ kind: "gap", reason: "absent" });
    // A fabricated quote is reported before a bad format.
    expect(validateItem(item("x", "$5,230.29", "Amount Paid: $5,230.29"), "money", invoiceV1)).toEqual({
      kind: "gap",
      reason: "quoted evidence does not appear in the document text",
    });
    // A bad format is reported before an ungrounded value.
    expect(validateItem(item("x", "five", "Total Due: $5,230.29"), "money", invoiceV1)).toEqual({
      kind: "gap",
      reason: "value has invalid format for type money",
    });
  });
});

describe("validateItem: market report", () => {
  it("makes median_household_income a gap with the LLM's reason", () => {
    const results = validateAll("market_report", marketReportItems, marketReport);
    expect(results.median_household_income).toEqual({
      kind: "gap",
      reason: "The report does not mention median household income.",
    });
  });

  it("makes a hallucinated median_household_income a gap", () => {
    const hallucinated = item("median_household_income", "78500", "Median household income in the submarket is $78,500.");
    expect(validateItem(hallucinated, "money", marketReport)).toEqual({
      kind: "gap",
      reason: "quoted evidence does not appear in the document text",
    });
  });

  it("accepts every other market report field", () => {
    const results = validateAll("market_report", marketReportItems, marketReport);
    const values = Object.entries(results).filter(([, r]) => r.kind === "value").map(([field]) => field);
    expect(values).toEqual(["report_quarter", "market_area", "vacancy_rate", "average_rent_1br", "year_over_year_rent_growth"]);
  });

  it("treats a field the LLM omitted entirely as a gap", () => {
    const results = validateAll("market_report", marketReportItems.slice(0, 5), marketReport);
    expect(results.median_household_income).toEqual({ kind: "gap", reason: "not found in document" });
  });
});

describe("validateItem: realistic outputs for invoice and lease", () => {
  it.each([
    ["invoice v1", "invoice", invoiceV1Items, invoiceV1],
    ["invoice v2", "invoice", invoiceV2Items, invoiceV2],
    ["lease", "lease", leaseItems, lease],
  ] as const)("%s: all 5 fields are values", (_name, type, items, text) => {
    const results = validateAll(type, [...items], text);
    expect(Object.values(results).map((r) => r.kind)).toEqual(["value", "value", "value", "value", "value"]);
  });
});

describe("format checks per type", () => {
  const cases: Record<FieldType, { valid: string[]; invalid: string[] }> = {
    date: {
      valid: ["2025-10-14", "2024-02-29", "2025-03-01"],
      invalid: ["10/14/2025", "2025-9-14", "2025-13-01", "2025-02-30", "2025-02-29", "October 14, 2025", "2025-10-14T00:00:00Z", ""],
    },
    money: {
      valid: ["5230.29", "5230", "5230.2", "0.50", "-75.00"],
      invalid: ["$5,230.29", "5,230.29", "5230.291", "5230.", ".50", "USD 5230", "5230.29 USD", ""],
    },
    percent: {
      valid: ["4.2", "3", "8.625", "-1.5", "0"],
      invalid: ["4.2%", "4,2", "four", "+4.2", "4.2 percent", ""],
    },
    number: {
      valid: ["24", "96", "0", "1.5", "-3"],
      invalid: ["24 months", "twenty-four", "1,200", "(24)", "1e3", ""],
    },
    string: {
      valid: ["INV-2025-0847", "Q3 2025", "Dana Okafor", "x"],
      invalid: ["", "   ", "\n\t"],
    },
  };

  describe.each(Object.entries(cases) as [FieldType, { valid: string[]; invalid: string[] }][])("%s", (type, { valid, invalid }) => {
    it.each(valid)("accepts %j", (value) => {
      expect(isValidFormat(value, type)).toBe(true);
    });
    it.each(invalid)("rejects %j", (value) => {
      expect(isValidFormat(value, type)).toBe(false);
    });
  });

  it.each([
    ["date", "due_date", "10/14/2025", "Due Date: 2025-10-14", invoiceV1],
    ["money", "total_amount", "$5,230.29", "Total Due: $5,230.29", invoiceV1],
    ["percent", "vacancy_rate", "4.2%", "declined to 4.2%,", marketReport],
    ["number", "term_months", "24 months", "twenty-four (24) months,", lease],
    ["string", "invoice_number", "  ", "Invoice Number: INV-2025-0847", invoiceV1],
  ] as const)("validateItem gives the format reason for type %s", (type, field, value, evidence, text) => {
    expect(validateItem(item(field, value, evidence), type, text)).toEqual({
      kind: "gap",
      reason: `value has invalid format for type ${type}`,
    });
  });
});

describe("diffAgainstPrevious: invoice v1 -> v2", () => {
  const v1 = validateAll("invoice", invoiceV1Items, invoiceV1);

  it("v1 against no previous version is 'first' for every field", () => {
    const decisions = diffAgainstPrevious([], v1, invoiceV1);
    for (const d of Object.values(decisions)) {
      expect(d).toEqual({ carry: "first", previousValueId: null, carryReview: false });
    }
    expect(Object.keys(decisions)).toHaveLength(5);
  });

  it("marks exactly due_date and total_amount as changed and carries the other 3 reviews", () => {
    const v2 = validateAll("invoice", invoiceV2Items, invoiceV2);
    const decisions = diffAgainstPrevious(asPrevious(v1, "approved"), v2, invoiceV2);
    expect(carryKinds(decisions)).toEqual({
      invoice_number: "unchanged",
      issue_date: "unchanged",
      due_date: "changed",
      vendor_name: "unchanged",
      total_amount: "changed",
    });
    expect(decisions.due_date).toEqual({ carry: "changed", previousValueId: "v1-due_date", carryReview: false });
    expect(decisions.total_amount).toEqual({ carry: "changed", previousValueId: "v1-total_amount", carryReview: false });
    expect(decisions.invoice_number).toEqual({ carry: "unchanged", previousValueId: "v1-invoice_number", carryReview: true });
  });

  it("still holds when the v2 text has extra lines inserted at the top", () => {
    const shifted = `RECEIVED 2025-11-20 BY ACCOUNTS PAYABLE\nScanned copy, page 1 of 1\n\n${invoiceV2}`;
    const v2 = validateAll("invoice", invoiceV2Items, shifted);
    expect(carryKinds(diffAgainstPrevious(asPrevious(v1, "approved"), v2, shifted))).toEqual({
      invoice_number: "unchanged",
      issue_date: "unchanged",
      due_date: "changed",
      vendor_name: "unchanged",
      total_amount: "changed",
    });
  });

  it("does not carry a review when the previous value was never reviewed", () => {
    const v2 = validateAll("invoice", invoiceV2Items, invoiceV2);
    const decisions = diffAgainstPrevious(asPrevious(v1, "pending"), v2, invoiceV2);
    expect(decisions.invoice_number).toEqual({ carry: "unchanged", previousValueId: "v1-invoice_number", carryReview: false });
  });

  it("carries corrected and already carried-over reviews too", () => {
    const v2 = validateAll("invoice", invoiceV2Items, invoiceV2);
    expect(diffAgainstPrevious(asPrevious(v1, "corrected"), v2, invoiceV2).vendor_name?.carryReview).toBe(true);
    expect(diffAgainstPrevious(asPrevious(v1, "carried_over"), v2, invoiceV2).vendor_name?.carryReview).toBe(true);
  });

  it("is changed when the value is the same but the reviewed passage is gone", () => {
    const prev: PreviousValue[] = [
      { id: "p1", field: "invoice_number", value: "INV-2025-0847", evidence: "Invoice No. INV-2025-0847", reviewState: "approved" },
    ];
    const next = { invoice_number: validateItem(invoiceV2Items[0]!, "string", invoiceV2) };
    expect(diffAgainstPrevious(prev, next, invoiceV2).invoice_number?.carry).toBe("changed");
  });

  it("is changed when the reviewed passage survives but the value differs", () => {
    const prev = asPrevious(v1, "approved").filter((p) => p.field === "issue_date");
    const next: Record<string, ValidationResult> = {
      issue_date: { kind: "value", value: "2025-09-15", evidence: "Issue Date: 2025-09-14" },
    };
    expect(diffAgainstPrevious(prev, next, invoiceV2).issue_date?.carry).toBe("changed");
  });
});

describe("diffAgainstPrevious: gaps", () => {
  const gapResult: ValidationResult = { kind: "gap", reason: "not found in document" };

  it("both gaps are unchanged, and a confirmed-missing review is carried", () => {
    const v1 = validateAll("market_report", marketReportItems, marketReport);
    const v2 = validateAll("market_report", marketReportItems, marketReport);
    const decisions = diffAgainstPrevious(asPrevious(v1, "approved"), v2, marketReport);
    expect(decisions.median_household_income).toEqual({
      carry: "unchanged",
      previousValueId: "v1-median_household_income",
      carryReview: true,
    });
    expect(Object.values(decisions).every((d) => d.carry === "unchanged")).toBe(true);
  });

  it("a value that becomes a gap is changed", () => {
    const v1 = validateAll("invoice", invoiceV1Items, invoiceV1);
    const decisions = diffAgainstPrevious(asPrevious(v1, "approved"), { total_amount: gapResult }, invoiceV1);
    expect(decisions.total_amount).toEqual({ carry: "changed", previousValueId: "v1-total_amount", carryReview: false });
  });

  it("a gap that becomes a value is changed", () => {
    const prev: PreviousValue[] = [
      { id: "p1", field: "median_household_income", value: null, evidence: null, reviewState: "approved" },
    ];
    const next: Record<string, ValidationResult> = {
      median_household_income: { kind: "value", value: "1985", evidence: "reached $1,985 per month," },
    };
    expect(diffAgainstPrevious(prev, next, marketReport).median_household_income).toEqual({
      carry: "changed",
      previousValueId: "p1",
      carryReview: false,
    });
  });
});
