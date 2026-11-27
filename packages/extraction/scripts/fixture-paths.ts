import { basename } from "node:path";
import { repoPath } from "@lomi/test-utils";

/** The assignment's fixture PDFs. */
export const PDF_DIR = repoPath("fixtures/documents");
/** Parsed fixture text that the packages/core tests read. */
export const TEXT_DIR = repoPath("packages/core/test/fixtures");

/** Path of a fixture PDF by file name: invoice-001.pdf -> fixtures/documents/invoice-001.pdf. */
export function pdfPath(pdfFile: string): string {
  return repoPath("fixtures/documents", pdfFile);
}

/** Text path for a PDF: invoice-001.v2.pdf -> packages/core/test/fixtures/invoice-001.v2.txt. */
export function textPathFor(pdfFile: string): string {
  return repoPath("packages/core/test/fixtures", `${basename(pdfFile, ".pdf")}.txt`);
}
