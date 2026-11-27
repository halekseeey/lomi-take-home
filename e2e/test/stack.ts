import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { documentDetailSchema, documentListSchema, versionAcceptedSchema } from "@lomi/core";
import type { DocumentDetail, DocumentType, VersionAccepted } from "@lomi/core";
import { repoPath } from "@lomi/test-utils";

/** Host URL of the API in the e2e stack; see e2e/docker-compose.e2e.yml. */
export const API_URL = "http://localhost:13000";

const COMPOSE_ARGS = ["compose", "-p", "lomi-e2e", "-f", "docker-compose.yml", "-f", "e2e/docker-compose.e2e.yml"];

/** Options of `compose`. */
export interface ComposeOptions {
  /** Extra variables for the compose file, such as E2E_LLM_PROVIDER. */
  env?: Record<string, string>;
  /** Stream the output to this process, for long commands like a build. */
  inherit?: boolean;
}

/**
 * Runs `docker compose` for the lomi-e2e project from the repo root and resolves with stdout.
 * Rejects with the command's output when it exits non-zero.
 */
export function compose(args: string[], { env = {}, inherit = false }: ComposeOptions = {}): Promise<string> {
  // A stray E2E_* variable in the caller's shell must not change which LLM the worker uses.
  const base = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("E2E_")));
  const child = spawn("docker", [...COMPOSE_ARGS, ...args], {
    cwd: repoPath("."),
    env: { ...base, ...env },
    stdio: inherit ? ["ignore", "inherit", "inherit"] : ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout?.on("data", (chunk: Buffer) => (output += chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer) => (output += chunk.toString()));
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve(output);
      else reject(new Error(`docker ${args.join(" ")} exited with ${code}\n${output}`));
    });
  });
}

/** Runs one SQL statement in the stack's Postgres and returns its rows as `|`-separated lines. */
export async function sql(statement: string): Promise<string[]> {
  const out = await compose(["exec", "-T", "postgres", "psql", "-U", "lomi", "-d", "lomi", "-tA", "-c", statement]);
  return out.split("\n").filter((line) => line.length > 0);
}

/** Prints one progress line, prefixed so it stands out between Docker and Vitest output. */
export function log(message: string): void {
  console.log(`[e2e] ${message}`);
}

/** One probe result: finished with a value, or still waiting with a short description of the state. */
export type Poll<T> = { done: true; value: T } | { done: false; state: string };

/** Options of `waitFor`. */
export interface WaitOptions {
  /** Prefix of the progress lines, such as "kill test". */
  label?: string;
  timeoutMs?: number;
  intervalMs?: number;
}

const HEARTBEAT_MS = 15_000;

/**
 * Polls `probe` until it is done. Prints a line when the state changes and a heartbeat every 15 s
 * while it does not, so a long wait stays quiet but never looks hung. A probe that throws counts
 * as "not yet", because the API is briefly unreachable while the stack restarts. On timeout the
 * error names the last state seen.
 */
export async function waitFor<T>(
  description: string,
  probe: () => Promise<Poll<T>>,
  { label, timeoutMs = 120_000, intervalMs = 500 }: WaitOptions = {},
): Promise<T> {
  const prefix = label ? `${label}: ` : "";
  const started = Date.now();
  const seconds = () => Math.round((Date.now() - started) / 1000);
  let lastState = "no answer yet";
  let lastPrinted = "";
  let lastPrintAt = 0;

  while (Date.now() - started < timeoutMs) {
    try {
      const poll = await probe();
      if (poll.done) return poll.value;
      lastState = poll.state;
    } catch (error) {
      lastState = `API unreachable (${error instanceof Error ? error.message : String(error)})`;
    }
    const now = Date.now();
    if (lastState !== lastPrinted || now - lastPrintAt >= HEARTBEAT_MS) {
      log(`${prefix}${description}: ${lastState} (${seconds()}s)`);
      lastPrinted = lastState;
      lastPrintAt = now;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`${prefix}timed out after ${seconds()}s ${description}; last state: ${lastState}`);
}

/** Reads the document list from the API. */
export async function listDocuments() {
  const response = await fetch(`${API_URL}/documents`);
  if (!response.ok) throw new Error(`GET /documents returned ${response.status}`);
  return documentListSchema.parse(await response.json()).documents;
}

/** Reads a document with one version and its values: the latest, or version `version`. */
export async function getDocument(documentId: string, version?: number): Promise<DocumentDetail> {
  const query = version === undefined ? "" : `?version=${version}`;
  const response = await fetch(`${API_URL}/documents/${documentId}${query}`);
  if (!response.ok) throw new Error(`GET /documents/${documentId}${query} returned ${response.status}`);
  return documentDetailSchema.parse(await response.json());
}

/** Options of `waitForStatus`. */
export interface WaitForStatusOptions extends WaitOptions {
  /** Version to watch; the latest when omitted. */
  version?: number;
  /** What the wait is for, for the progress lines. */
  note?: string;
}

/** Waits until a version has the given status, and returns the document. */
export function waitForStatus(documentId: string, status: string, options: WaitForStatusOptions = {}): Promise<DocumentDetail> {
  const { version, note = `waiting for ${version === undefined ? "" : `v${version} to be `}${status}`, ...wait } = options;
  return waitFor(
    note,
    async () => {
      const document = await getDocument(documentId, version);
      const state = `status ${document.version.status}, attempts ${document.version.attempts}`;
      return document.version.status === status ? { done: true, value: document } : { done: false, state };
    },
    wait,
  );
}

/** Waits until the API answers its health check, for example after `docker compose restart`. */
export async function waitForApi(label?: string): Promise<void> {
  await waitFor(
    "waiting for the API to answer",
    async () => ((await fetch(`${API_URL}/health`)).ok ? { done: true, value: true } : { done: false, state: "not healthy" }),
    { label },
  );
}

/** Result of an upload request. */
export interface UploadResult {
  status: number;
  accepted: VersionAccepted;
  /** Wall-clock time of the request. */
  elapsedMs: number;
}

/** Uploads a fixture PDF: a new document, or a new version of `documentId` when given. */
export async function uploadFixture(file: string, options: { type?: DocumentType; documentId?: string } = {}): Promise<UploadResult> {
  const form = new FormData();
  form.set("file", new Blob([await readFile(repoPath("fixtures", "documents", file))], { type: "application/pdf" }), file);
  const url = options.documentId ? `${API_URL}/documents/${options.documentId}/versions` : `${API_URL}/documents`;
  if (!options.documentId) form.set("type", options.type ?? "invoice");

  const started = performance.now();
  const response = await fetch(url, { method: "POST", body: form });
  const elapsedMs = performance.now() - started;
  if (!response.ok) throw new Error(`POST ${url} returned ${response.status}: ${await response.text()}`);
  return { status: response.status, accepted: versionAcceptedSchema.parse(await response.json()), elapsedMs };
}
