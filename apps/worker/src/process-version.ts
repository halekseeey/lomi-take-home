import {
  diffAgainstPrevious,
  getFields,
  validateItem,
  type ExtractionItem,
  type FieldDef,
  type ValidationResult,
} from "@lomi/core";
import { Prisma, type PrismaClient } from "@lomi/db";
import {
  LlmSchemaError,
  MISSING_ENTRY_REASON,
  PROMPT_VERSION,
  buildPrompt,
  parsePdf,
  type LlmInput,
  type LlmResult,
} from "@lomi/extraction";
import { enqueueExtraction, type EnqueueOptions, type ExtractionQueue } from "@lomi/queue";
import { MAX_ATTEMPTS, type WorkerConfig, type WorkerDeps } from "./deps.js";
import { claimVersion, startHeartbeat } from "./lease.js";

/** What one processVersion call did; the BullMQ processor acts on "retrying". */
export type ProcessResult =
  /** The claim matched no row: done, owned by a live attempt, or waiting for an earlier version. */
  | { outcome: "skipped" }
  | { outcome: "extracted"; attempt: number }
  /** The attempt failed, the version is queued again and a job is enqueued after `delayMs`. */
  | { outcome: "retrying"; attempt: number; delayMs: number; error: string }
  /** The last attempt failed; the version is failed with `error` as lastError. */
  | { outcome: "failed"; attempt: number; error: string }
  /** A newer attempt took the version over; everything this attempt wrote was rolled back. */
  | { outcome: "fenced"; attempt: number; error: string };

/** Thrown inside a fenced transaction when the version is no longer owned by this attempt. */
class LeaseLostError extends Error {
  constructor(attempt: number) {
    super(`attempt ${attempt} lost its lease to a newer attempt`);
  }
}

interface Run {
  versionId: string;
  attempt: number;
  /** Attempts before the last manual retry; `attempt - attemptBase` counts toward MAX_ATTEMPTS. */
  attemptBase: number;
  /** Set once the ExtractionAttempt row exists; a PDF parse error fails before that. */
  attemptId: string | null;
}

/**
 * Runs one extraction attempt of a version, following PLAN.md "Worker job". Safe to call any
 * number of times, concurrently or after a crash: the claim lets one call through, and every
 * state change it makes afterwards is fenced by its attempt number.
 */
export async function processVersion(versionId: string, deps: WorkerDeps): Promise<ProcessResult> {
  const claim = await claimVersion(deps.prisma, versionId);
  if (claim === null) return { outcome: "skipped" };

  const { attempt, attemptBase } = claim;
  const run: Run = { versionId, attempt, attemptBase, attemptId: null };
  const stopHeartbeat = startHeartbeat(deps.prisma, versionId, attempt, deps.config.heartbeatMs);
  let extracted: { documentId: string; version: number };
  try {
    extracted = await extract(run, deps);
  } catch (error) {
    stopHeartbeat();
    return await recordFailure(run, deps, error);
  }
  stopHeartbeat();

  await enqueueNextVersion(deps, extracted.documentId, extracted.version);
  return { outcome: "extracted", attempt };
}

/** Parse, prompt, LLM call, validation and the fenced commit. Any throw is a failed attempt. */
async function extract(run: Run, { prisma, llm }: WorkerDeps): Promise<{ documentId: string; version: number }> {
  const row = await prisma.documentVersion.findUniqueOrThrow({
    where: { id: run.versionId },
    select: { documentId: true, version: true, pdf: true, parsedText: true, document: { select: { type: true } } },
  });
  const text = await ensureParsedText(prisma, run.versionId, row.pdf, row.parsedText);
  const type = row.document.type;
  const fields: readonly FieldDef[] = getFields(type);

  // The attempt row holds the exact prompt before the call, so a call that hangs or kills the
  // worker still leaves a record of what was sent.
  const prompt = buildPrompt(type, fields, text);
  const { id: attemptId } = await prisma.extractionAttempt.create({
    data: {
      versionId: run.versionId,
      attempt: run.attempt,
      model: llm.model,
      promptVersion: PROMPT_VERSION,
      systemPrompt: prompt.system,
      prompt: prompt.user,
    },
    select: { id: true },
  });
  run.attemptId = attemptId;

  const result = await callLlm(prisma, llm, attemptId, { type, fields, text });
  const results = validateAll(fields, result.items, text);
  await commit(prisma, run, { documentId: row.documentId, version: row.version, fields, results, text, model: result.model });
  return { documentId: row.documentId, version: row.version };
}

/**
 * The version's parsed text, parsing the PDF only when none is stored. The text is written
 * once and never replaced, so evidence checked against it stays checkable, and a retry
 * validates against exactly the text the earlier attempt saw.
 */
async function ensureParsedText(
  prisma: PrismaClient,
  versionId: string,
  pdf: Uint8Array,
  parsedText: string | null,
): Promise<string> {
  if (parsedText !== null) return parsedText;
  const text = await parsePdf(pdf);
  const { count } = await prisma.documentVersion.updateMany({
    where: { id: versionId, parsedText: null },
    data: { parsedText: text },
  });
  if (count === 1) return text;
  const stored = await prisma.documentVersion.findUniqueOrThrow({ where: { id: versionId }, select: { parsedText: true } });
  return stored.parsedText ?? text;
}

/**
 * One LLM call. The raw response is stored on the attempt as soon as it arrives, and also when
 * the answer does not match the schema, so the answer can be debugged even if this attempt
 * later fails or is fenced out. The attempt row belongs to this attempt alone, so no fence.
 */
async function callLlm(
  prisma: PrismaClient,
  llm: WorkerDeps["llm"],
  attemptId: string,
  input: LlmInput,
): Promise<LlmResult> {
  let result: LlmResult;
  try {
    result = await llm.extract(input);
  } catch (error) {
    if (error instanceof LlmSchemaError) await storeRawResponse(prisma, attemptId, error.raw);
    throw error;
  }
  await storeRawResponse(prisma, attemptId, result.raw);
  return result;
}

async function storeRawResponse(prisma: PrismaClient, attemptId: string, raw: unknown): Promise<void> {
  await prisma.extractionAttempt.update({ where: { id: attemptId }, data: { rawResponse: toJson(raw) } });
}

/** Provider responses are plain JSON objects; the round trip drops anything that is not. */
function toJson(raw: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  if (raw === undefined || raw === null) return Prisma.JsonNull;
  return JSON.parse(JSON.stringify(raw)) as Prisma.InputJsonValue;
}

/** A value or a gap for every expected field; a field the LLM left out is a gap. */
function validateAll(
  fields: readonly FieldDef[],
  items: readonly ExtractionItem[],
  text: string,
): Record<string, ValidationResult> {
  const byField = new Map(items.map((item) => [item.field, item]));
  return Object.fromEntries(
    fields.map(({ field, type }) => {
      const item = byField.get(field) ?? { field, value: null, evidence: null, notFoundReason: MISSING_ENTRY_REASON };
      return [field, validateItem(item, type, text)];
    }),
  );
}

interface Extraction {
  documentId: string;
  version: number;
  fields: readonly FieldDef[];
  results: Record<string, ValidationResult>;
  text: string;
  model: string;
}

/**
 * Writes the whole result in one transaction fenced by the attempt number. A worker that
 * stalled past its lease while a newer attempt took over must not write anything: its status
 * update matches no row, and LeaseLostError rolls the transaction back. The fenced update runs
 * first, so it takes the row lock before any insert, and a racing claim waits for this
 * transaction and then sees the version extracted. The unique (versionId, field) index is the
 * last line of defence against duplicate values.
 */
async function commit(prisma: PrismaClient, run: Run, extraction: Extraction): Promise<void> {
  const attemptId = run.attemptId;
  if (attemptId === null) throw new Error("commit without an attempt row");

  await prisma.$transaction(async (tx) => {
    const previous = await tx.documentVersion.findFirst({
      where: { documentId: extraction.documentId, version: { lt: extraction.version }, status: "extracted" },
      orderBy: { version: "desc" },
      select: { id: true },
    });

    const fenced = await tx.documentVersion.updateMany({
      where: { id: run.versionId, status: "extracting", attempts: run.attempt },
      data: { status: "extracted", leaseUntil: null, comparedToVersionId: previous?.id ?? null },
    });
    if (fenced.count === 0) throw new LeaseLostError(run.attempt);

    const previousValues = previous ? await loadPreviousValues(tx, previous.id) : [];
    const latestReview = new Map(previousValues.map((v) => [v.id, v.reviews[0]]));
    const decisions = diffAgainstPrevious(previousValues, extraction.results, extraction.text);

    const rows = extraction.fields.map(({ field, type }) => {
      const result = extraction.results[field];
      const decision = decisions[field];
      if (!result || !decision) throw new Error(`no result for field ${field}`);
      const carried = decision.carryReview && decision.previousValueId !== null
        ? latestReview.get(decision.previousValueId)
        : undefined;
      return {
        value: {
          versionId: run.versionId,
          field,
          fieldType: type,
          value: result.kind === "value" ? result.value : null,
          evidence: result.kind === "value" ? result.evidence : null,
          gapReason: result.kind === "gap" ? result.reason : null,
          carry: decision.carry,
          previousValueId: decision.previousValueId,
          reviewState: carried ? ("carried_over" as const) : ("pending" as const),
        },
        carried,
      };
    });

    const created = await tx.extractedValue.createManyAndReturn({
      data: rows.map((r) => r.value),
      select: { id: true, field: true },
    });
    const idByField = new Map(created.map((v) => [v.field, v.id]));
    const reviews = rows.flatMap(({ value, carried }) => {
      const valueId = idByField.get(value.field);
      if (!carried || !valueId) return [];
      return [{
        valueId,
        action: carried.action,
        correctedValue: carried.correctedValue,
        note: carried.note,
        carriedFromReviewId: carried.id,
      }];
    });
    if (reviews.length > 0) await tx.review.createMany({ data: reviews });

    await tx.extractionAttempt.update({
      where: { id: attemptId },
      data: { outcome: "succeeded", finishedAt: new Date(), model: extraction.model },
    });
  });
}

/**
 * Values of the previous version with their latest review, read for the carry-over inside the
 * commit transaction. The previous version stays reviewable while this one extracts, so a
 * review may land at any moment. Reading here rather than before the LLM call catches reviews
 * written during the call. The FOR SHARE lock closes the last gap: a review transaction that
 * already locked a value row (FOR UPDATE) makes this read wait until it commits, so its review
 * is carried; one that comes later waits for this commit, then sees that its version is no
 * longer the latest extracted one and is rejected with 409, so no review is silently dropped.
 */
async function loadPreviousValues(tx: Prisma.TransactionClient, previousVersionId: string) {
  await tx.$queryRaw`SELECT id FROM "ExtractedValue" WHERE "versionId" = ${previousVersionId} FOR SHARE`;
  return tx.extractedValue.findMany({
    where: { versionId: previousVersionId },
    select: {
      id: true,
      field: true,
      value: true,
      evidence: true,
      reviewState: true,
      reviews: { orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1 },
    },
  });
}

/**
 * The failure path of PLAN.md "Worker job", in one transaction fenced like the commit: the
 * attempt is failed with the error, and the version goes back to queued for another attempt,
 * or to failed after MAX_ATTEMPTS since the last manual retry. If a newer attempt owns the version, nothing is written; the
 * reconciler closes this attempt's row once the version has no live lease. If Postgres itself
 * is down this throws, the version keeps its lease, and the reconciler recovers it on expiry.
 */
async function recordFailure(run: Run, { prisma, queue, config }: WorkerDeps, error: unknown): Promise<ProcessResult> {
  const message = errorMessage(error);
  const sinceRetry = run.attempt - run.attemptBase;
  const final = sinceRetry >= MAX_ATTEMPTS;
  try {
    await prisma.$transaction(async (tx) => {
      const fenced = await tx.documentVersion.updateMany({
        where: { id: run.versionId, status: "extracting", attempts: run.attempt },
        data: { status: final ? "failed" : "queued", leaseUntil: null, lastError: message },
      });
      if (fenced.count === 0) throw new LeaseLostError(run.attempt);
      if (run.attemptId !== null) {
        await tx.extractionAttempt.update({
          where: { id: run.attemptId },
          data: { outcome: "failed", error: message, finishedAt: new Date() },
        });
      }
    });
  } catch (txError) {
    if (txError instanceof LeaseLostError) return { outcome: "fenced", attempt: run.attempt, error: message };
    throw txError;
  }

  if (final) return { outcome: "failed", attempt: run.attempt, error: message };
  const delayMs = retryDelay(config, sinceRetry);
  await enqueueSafely(queue, run.versionId, { delayMs });
  return { outcome: "retrying", attempt: run.attempt, delayMs, error: message };
}

/** Delay after the n-th failed attempt since the last manual retry. */
function retryDelay({ retryDelaysMs }: WorkerConfig, n: number): number {
  return retryDelaysMs[Math.min(n, retryDelaysMs.length) - 1] ?? 0;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Versions of one document run in order: a later version waits as queued while an earlier
 * one is in flight, so once this one is extracted, the next queued version is enqueued.
 */
async function enqueueNextVersion(deps: WorkerDeps, documentId: string, version: number): Promise<void> {
  try {
    const next = await deps.prisma.documentVersion.findFirst({
      where: { documentId, version: { gt: version }, status: "queued" },
      orderBy: { version: "asc" },
      select: { id: true },
    });
    if (next) await enqueueExtraction(deps.queue, next.id);
  } catch (error) {
    console.warn(`document ${documentId}: could not enqueue the next version; the reconciler will`, error);
  }
}

/**
 * Enqueues after a committed state change. A Redis error must not undo or fail that change:
 * the version is queued in Postgres, and the reconciler enqueues it on its next run.
 */
async function enqueueSafely(queue: ExtractionQueue, versionId: string, options: EnqueueOptions): Promise<void> {
  try {
    await enqueueExtraction(queue, versionId, options);
  } catch (error) {
    console.warn(`version ${versionId}: enqueue failed; the reconciler will retry`, error);
  }
}
