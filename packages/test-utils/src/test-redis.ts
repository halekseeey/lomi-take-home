import { randomUUID } from "node:crypto";
import { loadRepoEnv } from "./env.js";

/** Redis for tests: REDIS_URL, by default localhost. Tests isolate themselves by queue name. */
export function testRedisUrl(): string {
  loadRepoEnv();
  return process.env.REDIS_URL ?? "redis://localhost:6379";
}

/**
 * A queue name no other test uses, so tests never see each other's jobs even when they share
 * one Redis. BullMQ rejects ":" in queue names, so the name has none.
 */
export function testQueueName(): string {
  return `test-extraction-${randomUUID()}`;
}

/** The part of a BullMQ Queue that removeTestQueue needs. */
export interface ObliterableQueue {
  obliterate(opts: { force: boolean }): Promise<void>;
  close(): Promise<void>;
}

/** Deletes every key of a test queue, including active jobs, then closes its connection. */
export async function removeTestQueue(queue: ObliterableQueue): Promise<void> {
  await queue.obliterate({ force: true });
  await queue.close();
}
