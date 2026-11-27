// Request and response bodies for the endpoints in PLAN.md "API and UI", shared by apps/api
// (validation) and apps/web (typed fetch). Timestamps travel as ISO 8601 strings.
import { z } from "zod";
import {
  carryKindSchema,
  documentTypeSchema,
  reviewActionSchema,
  reviewStateSchema,
  versionStatusSchema,
} from "./enums.js";
import { fieldTypeSchema } from "./fields.js";

const idSchema = z.string().min(1);
const versionNumberSchema = z.number().int().positive();
const countSchema = z.number().int().nonnegative();
const timestampSchema = z.iso.datetime();

/** Path params of `/documents/:id/...` and `/values/:id/review`. */
export const idParamsSchema = z.object({ id: idSchema });
/** A non-empty id; whether the row exists is the route's check. */
export type IdParams = z.infer<typeof idParamsSchema>;

/** Path params of `GET /documents/:id/versions/:n/text`; `n` is coerced from the URL string. */
export const versionTextParamsSchema = z.object({ id: idSchema, n: z.coerce.number().int().positive() });
/** Document id and a version number that is a positive integer. */
export type VersionTextParams = z.infer<typeof versionTextParamsSchema>;

/** Query of `GET /documents/:id`; without `version` the latest version is returned. */
export const documentQuerySchema = z.object({ version: z.coerce.number().int().positive().optional() });
/** `version` is a positive integer when present. */
export type DocumentQuery = z.infer<typeof documentQuerySchema>;

/** Non-file parts of the `POST /documents` multipart body. The API checks the file part itself. */
export const createDocumentFieldsSchema = z.object({
  type: documentTypeSchema,
  title: z.string().trim().min(1).optional(),
});
/** A known document type, and a trimmed non-empty title when present. */
export type CreateDocumentFields = z.infer<typeof createDocumentFieldsSchema>;

/** Response of `POST /documents`, `POST /documents/:id/versions` and `POST /documents/:id/retry`. */
export const versionAcceptedSchema = z.object({
  documentId: idSchema,
  versionId: idSchema,
  version: versionNumberSchema,
  status: versionStatusSchema,
});
/** The version that was created, re-queued, or matched by SHA-256 dedupe. */
export type VersionAccepted = z.infer<typeof versionAcceptedSchema>;

/** Body of `POST /values/:id/review`: approve (optional note), or correct with a value and optional note. */
export const reviewRequestSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("approve"), note: z.string().trim().min(1).optional() }),
  z.strictObject({
    action: z.literal("correct"),
    value: z.string().trim().min(1),
    note: z.string().trim().min(1).optional(),
  }),
]);
/** No unknown keys; a value and a note are trimmed and non-empty. The API stores a correction equal to the extracted value as an approve. */
export type ReviewRequest = z.infer<typeof reviewRequestSchema>;

/** One append-only review; `carriedFromReviewId` is set when copied from the previous version. */
export const reviewSchema = z.object({
  id: idSchema,
  action: reviewActionSchema,
  correctedValue: z.string().nullable(),
  note: z.string().nullable(),
  carriedFromReviewId: idSchema.nullable(),
  createdAt: timestampSchema,
});
/** A review as returned by the API. */
export type ReviewDto = z.infer<typeof reviewSchema>;

/** Response of `POST /values/:id/review`. */
export const reviewResponseSchema = z.object({
  valueId: idSchema,
  reviewState: reviewStateSchema,
  review: reviewSchema,
});
/** The stored review and the value's resulting review state. */
export type ReviewResponse = z.infer<typeof reviewResponseSchema>;

/** One document version without its values. */
export const versionSummarySchema = z.object({
  id: idSchema,
  version: versionNumberSchema,
  status: versionStatusSchema,
  attempts: countSchema,
  lastError: z.string().nullable(),
  fileName: z.string(),
  createdAt: timestampSchema,
});
/** A version's number, status, attempts and last error. */
export type VersionSummary = z.infer<typeof versionSummarySchema>;

/** Same field in the version this one was compared to. */
export const previousValueSchema = z.object({
  id: idSchema,
  value: z.string().nullable(),
  effectiveValue: z.string().nullable(),
  review: reviewSchema.nullable(),
});
/** The previous version's value for a field, with its latest review. */
export type PreviousValueDto = z.infer<typeof previousValueSchema>;

/** One extracted field of a version, as the review UI shows it. */
export const extractedValueSchema = z.object({
  id: idSchema,
  field: z.string(),
  fieldType: fieldTypeSchema,
  /** What the LLM said; null = gap. Never changes. */
  value: z.string().nullable(),
  /** Latest review's correctedValue ?? value. */
  effectiveValue: z.string().nullable(),
  evidence: z.string().nullable(),
  gapReason: z.string().nullable(),
  carry: carryKindSchema,
  reviewState: reviewStateSchema,
  /** Latest review of this value. */
  review: reviewSchema.nullable(),
  previous: previousValueSchema.nullable(),
});
/** A value or gap with its evidence, review and carry-over context. */
export type ExtractedValueDto = z.infer<typeof extractedValueSchema>;

/** Response of `GET /documents/:id`: one version (latest unless `?version=N`) and its values. */
export const documentDetailSchema = z.object({
  id: idSchema,
  type: documentTypeSchema,
  title: z.string(),
  version: versionSummarySchema.extend({ comparedToVersion: versionNumberSchema.nullable() }),
  values: z.array(extractedValueSchema),
});
/** A document with one version and its values. */
export type DocumentDetail = z.infer<typeof documentDetailSchema>;

/**
 * Response of `GET /documents/:id/progress`, for the latest extracted version. The counts do not
 * overlap and add up to the number of values: `gaps` are gaps nobody has reviewed yet, `pending`
 * are unreviewed values, and a gap that was approved, corrected or carried over counts there.
 */
export const progressSchema = z.object({
  pending: countSchema,
  approved: countSchema,
  corrected: countSchema,
  carriedOver: countSchema,
  gaps: countSchema,
});
/** Review counts of one version. */
export type Progress = z.infer<typeof progressSchema>;

/** Response of `GET /documents`. */
export const documentListSchema = z.object({
  documents: z.array(
    z.object({
      id: idSchema,
      type: documentTypeSchema,
      title: z.string(),
      latestVersion: versionSummarySchema,
      /** null until a version has been extracted. */
      progress: progressSchema.nullable(),
    }),
  ),
});
/** Every document with its latest version and progress. */
export type DocumentList = z.infer<typeof documentListSchema>;

/** Response of `GET /documents/:id/versions`. */
export const versionListSchema = z.object({ versions: z.array(versionSummarySchema) });
/** All versions of a document. */
export type VersionList = z.infer<typeof versionListSchema>;

/** Response of `GET /documents/:id/versions/:n/text`; text is null until the version is parsed. */
export const versionTextSchema = z.object({ version: versionNumberSchema, text: z.string().nullable() });
/** Parsed text of one version. */
export type VersionText = z.infer<typeof versionTextSchema>;

/** Body of every 4xx/5xx response: a stable machine-readable code and a readable message. */
export const errorResponseSchema = z.object({ error: z.string(), message: z.string() });
/** `{ error, message }`; `error` is a snake_case code such as "not_found". */
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
