import { defineConfig } from "vitest/config";
import { TEST_DATABASE_URL } from "#test/test-database.js";

/** Every test runs against lomi_test with all migrations applied, one file at a time. */
export default defineConfig({
  test: {
    // The client singleton reads DATABASE_URL, so point it at lomi_test for every test file.
    env: { DATABASE_URL: TEST_DATABASE_URL },
    globalSetup: ["./test/global-setup.ts"],
    setupFiles: ["./test/setup.ts"],
    // All files share one database and truncate it between tests.
    fileParallelism: false,
  },
});
