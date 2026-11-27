import { prisma } from "@lomi/db";
import { truncateAllTables } from "@lomi/test-utils";
import { afterAll, afterEach, beforeEach } from "vitest";
import { runCleanups } from "./helpers.js";

beforeEach(async () => {
  await truncateAllTables(prisma);
});

afterEach(async () => {
  await runCleanups();
});

afterAll(async () => {
  await prisma.$disconnect();
});
