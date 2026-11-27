import { extractText } from "unpdf";

/** Plain text of a PDF, one string per page, pages joined with a blank line. */
export async function parsePdf(bytes: Uint8Array): Promise<string> {
  // PDF.js rejects Node Buffers and may detach the buffer it is given, so pass a private copy.
  const { text } = await extractText(new Uint8Array(bytes), { mergePages: false });
  return text.join("\n\n");
}
