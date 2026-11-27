import {
  documentDetailSchema,
  documentListSchema,
  errorResponseSchema,
  reviewResponseSchema,
  versionAcceptedSchema,
  versionListSchema,
  versionTextSchema,
  type DocumentDetail,
  type DocumentList,
  type DocumentType,
  type ReviewRequest,
  type ReviewResponse,
  type VersionAccepted,
  type VersionList,
  type VersionText,
} from "@lomi/core";
import { z } from "zod";

const baseUrl = (import.meta.env.VITE_API_URL ?? "/api").replace(/\/$/, "");

/** An HTTP error with the API's `{ error, message }` body, or a network or parsing failure (status 0). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

/** The text to show next to a failed action; unknown errors get a generic line. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}

async function request<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, init);
  } catch {
    throw new ApiError(0, "network_error", "Could not reach the server. Check your connection and try again.");
  }

  const body: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const parsed = errorResponseSchema.safeParse(body);
    if (parsed.success) throw new ApiError(response.status, parsed.data.error, parsed.data.message);
    throw new ApiError(response.status, "unknown_error", `The server answered with status ${response.status}. Try again.`);
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError(response.status, "invalid_response", "The server sent an unexpected response. Try again.");
  }
  return parsed.data;
}

function jsonInit(method: string, body?: unknown): RequestInit {
  return body === undefined
    ? { method }
    : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export function getDocuments(): Promise<DocumentList> {
  return request("/documents", documentListSchema);
}

export function getDocument(id: string, version: number): Promise<DocumentDetail> {
  return request(`/documents/${encodeURIComponent(id)}?version=${version}`, documentDetailSchema);
}

export function getVersions(id: string): Promise<VersionList> {
  return request(`/documents/${encodeURIComponent(id)}/versions`, versionListSchema);
}

export function getVersionText(id: string, version: number): Promise<VersionText> {
  return request(`/documents/${encodeURIComponent(id)}/versions/${version}/text`, versionTextSchema);
}

/** Deletes a document with everything under it. The API answers 204 with no body. */
export function deleteDocument(id: string): Promise<null> {
  return request(`/documents/${encodeURIComponent(id)}`, z.null(), jsonInit("DELETE"));
}

export function postReview(valueId: string, body: ReviewRequest): Promise<ReviewResponse> {
  return request(`/values/${encodeURIComponent(valueId)}/review`, reviewResponseSchema, jsonInit("POST", body));
}

export function postRetry(documentId: string): Promise<VersionAccepted> {
  return request(`/documents/${encodeURIComponent(documentId)}/retry`, versionAcceptedSchema, jsonInit("POST"));
}

export function postDocument(type: DocumentType, file: File): Promise<VersionAccepted> {
  const form = new FormData();
  // The API reads fields before the file part, so `type` goes first.
  form.append("type", type);
  form.append("file", file);
  return request("/documents", versionAcceptedSchema, { method: "POST", body: form });
}

export function postVersion(documentId: string, file: File): Promise<VersionAccepted> {
  const form = new FormData();
  form.append("file", file);
  return request(`/documents/${encodeURIComponent(documentId)}/versions`, versionAcceptedSchema, {
    method: "POST",
    body: form,
  });
}
