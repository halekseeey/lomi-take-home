import type { FastifyRequest } from "fastify";
import { badRequest } from "#src/errors.js";

/** The one PDF of a multipart request and its text fields. */
export interface PdfUpload {
  fields: Record<string, string>;
  fileName: string;
  bytes: Buffer;
}

const PDF_MAGIC = Buffer.from("%PDF-");

/**
 * Reads a multipart request into text fields and exactly one PDF. The mime type is the
 * client's claim, so the first bytes must be "%PDF-" too. Nothing here parses the PDF:
 * parsing and the LLM belong to the worker. A file over the multipart limit makes
 * `toBuffer` throw a 413 error that the error handler maps.
 */
export async function readPdfUpload(request: FastifyRequest): Promise<PdfUpload> {
  if (!request.isMultipart()) throw badRequest("Send multipart/form-data with a file part.");

  const fields: Record<string, string> = {};
  let file: { fileName: string; mimeType: string; bytes: Buffer } | undefined;
  for await (const part of request.parts()) {
    if (part.type === "field") {
      if (typeof part.value === "string") fields[part.fieldname] = part.value;
      continue;
    }
    if (part.fieldname !== "file" || file) {
      // Drain the stream so the request can finish before the error is sent.
      await part.toBuffer();
      throw badRequest('Send exactly one file, in the form field "file".');
    }
    file = { fileName: part.filename, mimeType: part.mimetype, bytes: await part.toBuffer() };
  }

  if (!file) throw badRequest('Missing the "file" part.');
  const mime = file.mimeType.split(";")[0]?.trim().toLowerCase();
  if (mime !== "application/pdf") throw badRequest(`Only application/pdf is accepted, got ${file.mimeType}.`);
  if (!file.bytes.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
    throw badRequest("The file is not a PDF: it does not start with %PDF-.");
  }
  return { fields, fileName: file.fileName || "document.pdf", bytes: file.bytes };
}
