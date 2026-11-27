import type { FakeOutput } from "@lomi/extraction";

// Realistic LLM answers for the fixture PDFs; every quote appears in the parsed text. The v2
// answers quote two unchanged facts differently from v1, as a second LLM run may.

/** invoice-001.pdf */
export const INVOICE_V1: Record<string, FakeOutput> = {
  invoice_number: { value: "INV-2025-0847", evidence: "Invoice Number: INV-2025-0847" },
  issue_date: { value: "2025-09-14", evidence: "Issue Date: 2025-09-14" },
  due_date: { value: "2025-10-14", evidence: "Due Date: 2025-10-14" },
  vendor_name: { value: "Meridian Office Supplies LLC", evidence: "MERIDIAN OFFICE SUPPLIES LLC" },
  total_amount: { value: "5230.29", evidence: "Total Due: $5,230.29" },
};

/** invoice-001.v2.pdf: due_date and total_amount changed. */
export const INVOICE_V2: Record<string, FakeOutput> = {
  invoice_number: { value: "INV-2025-0847", evidence: "INV-2025-0847" },
  issue_date: { value: "2025-09-14", evidence: "This revised invoice supersedes the version issued on 2025-09-14 and" },
  due_date: { value: "2025-11-13", evidence: "Due Date: 2025-11-13" },
  vendor_name: { value: "Meridian Office Supplies LLC", evidence: "MERIDIAN OFFICE SUPPLIES LLC" },
  total_amount: { value: "6126.45", evidence: "Total Due: $6,126.45" },
};

/** lease-excerpt-001.pdf */
export const LEASE: Record<string, FakeOutput> = {
  tenant_name: { value: "Dana Okafor", evidence: 'Residential LP ("Landlord") and Dana Okafor ("Tenant").' },
  monthly_rent: {
    value: "2350.00",
    evidence: "Tenant shall pay Landlord monthly rent of $2,350.00, due on the first day of each calendar month.",
  },
  security_deposit: { value: "3525.00", evidence: "deposit with Landlord the sum of $3,525.00 as a security deposit," },
  lease_start: { value: "2025-03-01", evidence: "months, commencing on March 1, 2025 and ending on February 28, 2027," },
  term_months: { value: "24", evidence: "The initial term of this Lease shall be twenty-four (24) months," },
};

/** Reason the market report answer gives for the field the report does not contain. */
export const MEDIAN_INCOME_REASON = "The report does not mention median household income.";

/** market-report-excerpt-001.pdf: median_household_income is not in the document. */
export const MARKET_REPORT: Record<string, FakeOutput> = {
  report_quarter: { value: "Q3 2025", evidence: "Reporting Period: Q3 2025" },
  market_area: { value: "Eastport-Harborview Submarket", evidence: "Market Area: Eastport-Harborview Submarket" },
  vacancy_rate: { value: "4.2", evidence: "The overall vacancy rate declined to 4.2%, down from 4.9% in the prior quarter," },
  average_rent_1br: { value: "1985", evidence: "Average asking rent for a one-bedroom unit reached $1,985 per month," },
  year_over_year_rent_growth: { value: "3.8", evidence: "a year-over-year increase of 3.8%." },
  median_household_income: { value: null, evidence: null, notFoundReason: MEDIAN_INCOME_REASON },
};
