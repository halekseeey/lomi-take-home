import { z } from "zod";

// Mirrors of the Prisma enums in packages/db/prisma/schema.prisma. Core cannot import Prisma.

/** Document types; the keys of FIELDS. */
export const documentTypeSchema = z.enum(["invoice", "lease", "market_report"]);
/** Type of a document; decides which fields are extracted. */
export type DocumentType = z.infer<typeof documentTypeSchema>;

/** Extraction status of a document version. */
export const versionStatusSchema = z.enum(["queued", "extracting", "extracted", "failed"]);
/** Where a version is in the extraction pipeline; a document's status is its latest version's. */
export type VersionStatus = z.infer<typeof versionStatusSchema>;

/** Cached state of a value's latest review; "pending" means nobody has reviewed it. */
export const reviewStateSchema = z.enum(["pending", "approved", "corrected", "carried_over"]);
/** Review state of one extracted value, cached from its latest review. */
export type ReviewState = z.infer<typeof reviewStateSchema>;

/** How a value relates to the same field in the previous extracted version. */
export const carryKindSchema = z.enum(["first", "unchanged", "changed"]);
/** Carry-over relation of a value to the previous extracted version. */
export type CarryKind = z.infer<typeof carryKindSchema>;

/** What a reviewer did to a value. */
export const reviewActionSchema = z.enum(["approve", "correct"]);
/** A reviewer's action; "correct" carries a corrected value. */
export type ReviewAction = z.infer<typeof reviewActionSchema>;
