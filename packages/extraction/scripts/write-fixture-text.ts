// Parses every PDF in fixtures/documents with parsePdf and writes the text that the
// packages/core tests run against. Re-run after changing the parser: pnpm fixtures:text
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { relative } from "node:path";
import { parsePdf } from "#src/pdf.js";
import { PDF_DIR, TEXT_DIR, pdfPath, textPathFor } from "./fixture-paths.js";

const pdfFiles = (await readdir(PDF_DIR)).filter((name) => name.endsWith(".pdf")).sort();
if (pdfFiles.length === 0) throw new Error(`No PDFs in ${PDF_DIR}`);

await mkdir(TEXT_DIR, { recursive: true });
for (const name of pdfFiles) {
  const text = await parsePdf(await readFile(pdfPath(name)));
  const out = textPathFor(name);
  await writeFile(out, text, "utf8");
  console.log(`${name} -> ${relative(process.cwd(), out)} (${text.length} chars)`);
}
