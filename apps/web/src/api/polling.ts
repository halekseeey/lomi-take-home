import type { VersionStatus } from "@lomi/core";

export const BUSY_POLL_MS = 2_000;
export const IDLE_POLL_MS = 15_000;

/** True while the worker still owes this version a result. */
export function isBusy(status: VersionStatus): boolean {
  return status === "queued" || status === "extracting";
}

/** Poll fast while any given version is queued or extracting, slowly otherwise. */
export function pollInterval(statuses: readonly VersionStatus[]): number {
  return statuses.some(isBusy) ? BUSY_POLL_MS : IDLE_POLL_MS;
}
