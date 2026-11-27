import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "#src/generated/client.js";

/** Prisma 7 requires a driver adapter; this wires the node-postgres one. */
export function createPrismaClient(connectionString: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  return url;
}

/** One client per process. ES modules are evaluated once, so a module-level const is a singleton. */
export const prisma: PrismaClient = createPrismaClient(databaseUrl());
