import { compose, listDocuments, log, waitFor } from "./stack.js";

const SEEDED_DOCUMENTS = 3;

/**
 * Starts the e2e stack from scratch and waits until the seeded documents are extracted. The
 * returned function removes the stack and its volumes. A failed start removes it too, because
 * vitest does not run the teardown when setup throws.
 */
export default async function setup(): Promise<() => Promise<void>> {
  log("removing any old e2e stack...");
  await compose(["down", "-v", "--remove-orphans"]);
  try {
    log("building and starting the stack...");
    await compose(["up", "--build", "-d"]);
    await waitFor(
      `waiting for ${SEEDED_DOCUMENTS} seeded documents`,
      async () => {
        const documents = await listDocuments();
        const extracted = documents.filter((d) => d.latestVersion.status === "extracted").length;
        return documents.length === SEEDED_DOCUMENTS && extracted === SEEDED_DOCUMENTS
          ? { done: true, value: true }
          : { done: false, state: `${extracted}/${SEEDED_DOCUMENTS} extracted` };
      },
      { timeoutMs: 180_000, intervalMs: 1_000 },
    );
    log("stack is ready");
  } catch (error) {
    console.error(await compose(["logs", "--tail", "40"]).catch(() => "no logs available"));
    await compose(["down", "-v"]).catch(() => undefined);
    throw error;
  }
  return async () => {
    log("removing the stack and its volumes...");
    await compose(["down", "-v"]);
  };
}
