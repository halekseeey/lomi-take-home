import { loadRootEnv } from "../src/load-env.js";

loadRootEnv();

/** Connection string of the throwaway test database (never the dev database). */
export const TEST_DATABASE_URL: string =
  process.env.DATABASE_URL_TEST ?? "postgresql://lomi:lomi@localhost:5432/lomi_test";

// Tests truncate every table, so refuse to run against anything that is not a test database.
const databaseName = new URL(TEST_DATABASE_URL).pathname.replace(/^\//, "");
if (!databaseName.endsWith("_test")) {
  throw new Error(
    `DATABASE_URL_TEST must point to a database whose name ends with "_test", got "${databaseName}"`,
  );
}
