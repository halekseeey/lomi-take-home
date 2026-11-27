import { execFileSync } from "node:child_process";
import pg from "pg";
import { loadRepoEnv } from "./env.js";
import { repoPath } from "./repo-root.js";

/**
 * Connection string of the throwaway test database: DATABASE_URL_TEST, by default lomi_test on
 * localhost. Throws unless the database name ends with "_test", because tests truncate every
 * table and must never run against the dev database.
 */
export function testDatabaseUrl(): string {
  loadRepoEnv();
  const url = process.env.DATABASE_URL_TEST ?? "postgresql://lomi:lomi@localhost:5432/lomi_test";
  const databaseName = new URL(url).pathname.replace(/^\//, "");
  if (!databaseName.endsWith("_test")) {
    throw new Error(`DATABASE_URL_TEST must point to a database whose name ends with "_test", got "${databaseName}"`);
  }
  return url;
}

/** Applies all migrations of packages/db to the test database. Idempotent. */
export function migrateTestDatabase(): void {
  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
    cwd: repoPath("packages/db"),
    env: { ...process.env, DATABASE_URL: testDatabaseUrl() },
    stdio: "inherit",
  });
}

// Any constant works; it only has to be the same in every package's test run.
const TEST_DATABASE_LOCK = 4_242_001;

/**
 * Takes a session-level advisory lock on the test database and resolves once it is held; the
 * returned function releases it. Turbo runs the test tasks of different packages in parallel,
 * and they share one database that each truncates between tests, so every package holds this
 * lock for its whole run. A crashed run releases it when its connection closes.
 */
export async function lockTestDatabase(): Promise<() => Promise<void>> {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  await client.query("SELECT pg_advisory_lock($1)", [TEST_DATABASE_LOCK]);
  return async () => {
    await client.end();
  };
}

/**
 * Vitest globalSetup for packages with database tests: waits for the test database lock, then
 * applies all migrations. The returned teardown releases the lock.
 */
export async function setupTestDatabase(): Promise<() => Promise<void>> {
  const release = await lockTestDatabase();
  try {
    migrateTestDatabase();
  } catch (error) {
    await release();
    throw error;
  }
  return release;
}

/** The raw-SQL part of a PrismaClient that truncateAllTables needs. */
export interface RawSqlClient {
  $queryRawUnsafe<T = unknown>(query: string): PromiseLike<T>;
  $executeRawUnsafe(query: string): PromiseLike<number>;
}

/**
 * Empties every table of the public schema except Prisma's migration table. Table names come
 * from the catalog, so models added to the schema are covered without editing this function.
 */
export async function truncateAllTables(client: RawSqlClient): Promise<void> {
  const tables = await client.$queryRawUnsafe<{ tablename: string }[]>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'",
  );
  if (tables.length === 0) return;
  const list = tables.map((t) => `"${t.tablename}"`).join(", ");
  await client.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}
