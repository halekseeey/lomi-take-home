import { prisma } from "@lomi/db";
import { truncateAllTables } from "@lomi/test-utils";
import { afterAll, afterEach, beforeEach } from "vitest";
import { runCleanups } from "./helpers.js";

beforeEach(async () => {
  await truncateAllTables(prisma);
});

// Workers and loops are stopped before their queues are removed, so no job runs on into the
// next test's freshly truncated tables.
afterEach(async () => {
  await runCleanups();
});

afterAll(async () => {
  await prisma.$disconnect();
});
