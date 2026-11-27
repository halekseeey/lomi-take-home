import type { ErrorResponse } from "@lomi/core";
import { Prisma } from "@lomi/db";
import { ZodError } from "zod";

/** An error with the HTTP status and error code the client should see. */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** 400 for a request that does not match its zod schema or is otherwise malformed. */
export const badRequest = (message: string): HttpError => new HttpError(400, "validation_error", message);

/** 404 for a document, version or value that does not exist. */
export const notFound = (message: string): HttpError => new HttpError(404, "not_found", message);

/** 409 for a request that conflicts with the current state of the resource. */
export const conflict = (message: string): HttpError => new HttpError(409, "conflict", message);

/** An error response and its status, ready to send. */
export interface MappedError {
  statusCode: number;
  body: ErrorResponse;
  /** True for errors that are bugs or outages, which are logged at error level. */
  unexpected: boolean;
}

// Prisma codes for "cannot reach the database": can't reach (P1001), timed out (P1002, P1008),
// connection closed (P1017) and pool timeout (P2024).
const DATABASE_DOWN_CODES = new Set(["P1001", "P1002", "P1008", "P1017", "P2024"]);
const NETWORK_ERROR_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "EPIPE"]);

/**
 * True when the error, or anything in its cause chain, means Postgres cannot be reached. With
 * the pg driver adapter a dead database surfaces as a Prisma error, a driver adapter error or
 * the raw socket error, depending on where the connection failed.
 */
export function isDatabaseUnavailable(error: unknown): boolean {
  const seen = new Set<unknown>();
  for (let current = error; current instanceof Error && !seen.has(current); current = current.cause) {
    seen.add(current);
    if (current instanceof Prisma.PrismaClientInitializationError) return true;
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && (DATABASE_DOWN_CODES.has(code) || NETWORK_ERROR_CODES.has(code))) return true;
    if (current.name === "DriverAdapterError" && /ECONNREFUSED|connect|terminat/i.test(current.message)) return true;
  }
  return false;
}

function issueMessage(error: ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "request"}: ${issue.message}`)
    .join("; ");
}

/** Maps anything a route or Fastify throws to the `{ error, message }` body and status code. */
export function mapError(error: unknown): MappedError {
  if (error instanceof HttpError) {
    return { statusCode: error.statusCode, body: { error: error.code, message: error.message }, unexpected: false };
  }
  if (error instanceof ZodError) {
    return { statusCode: 400, body: { error: "validation_error", message: issueMessage(error) }, unexpected: false };
  }
  if (isDatabaseUnavailable(error)) {
    return {
      statusCode: 503,
      body: { error: "service_unavailable", message: "The database is unreachable; try again shortly." },
      unexpected: true,
    };
  }
  // Fastify and its plugins set statusCode on their own client errors (bad JSON, body too
  // large, a file over the multipart limit).
  const statusCode = (error as { statusCode?: unknown } | null)?.statusCode;
  if (typeof statusCode === "number" && statusCode >= 400 && statusCode < 500 && error instanceof Error) {
    const code = statusCode === 413 ? "payload_too_large" : statusCode === 404 ? "not_found" : "validation_error";
    return { statusCode, body: { error: code, message: error.message }, unexpected: false };
  }
  return {
    statusCode: 500,
    body: { error: "internal_error", message: "Something went wrong on the server." },
    unexpected: true,
  };
}
