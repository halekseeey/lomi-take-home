import { truncateAllTables } from "@lomi/test-utils";
import { afterAll, beforeEach } from "vitest";
import { prisma } from "#src/client.js";

beforeEach(async () => {
  await truncateAllTables(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});
