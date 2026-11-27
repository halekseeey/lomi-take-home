import { readFile, readdir } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { PDF_DIR, pdfPath, textPathFor } from "#scripts/fixture-paths.js";
import { parsePdf } from "#src/index.js";

const pdfFiles = (await readdir(PDF_DIR)).filter((name) => name.endsWith(".pdf")).sort();

describe("parsePdf", () => {
  it("finds the 4 fixture PDFs", () => {
    expect(pdfFiles).toHaveLength(4);
  });

  // The core tests run against these committed .txt files; they must be what the worker sees.
  it.each(pdfFiles)("%s matches its committed fixture text", async (name) => {
    const bytes = await readFile(pdfPath(name));
    const text = await parsePdf(bytes);
    expect(text).toBe(await readFile(textPathFor(name), "utf8"));
  });

  it("accepts a Node Buffer and leaves it intact", async () => {
    const bytes = await readFile(pdfPath("invoice-001.pdf"));
    const before = bytes.byteLength;
    await parsePdf(bytes);
    expect(bytes.byteLength).toBe(before);
  });
});
