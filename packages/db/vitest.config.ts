import { testDatabaseUrl } from "@lomi/test-utils";
import { defineConfig } from "vitest/config";

/** Every test runs against lomi_test with all migrations applied, one file at a time. */
export default defineConfig({
  test: {
    // The client singleton reads DATABASE_URL, so point it at lomi_test for every test file.
    env: { DATABASE_URL: testDatabaseUrl() },
    globalSetup: ["./test/global-setup.ts"],
    setupFiles: ["./test/setup.ts"],
    // All files share one database and truncate it between tests.
    fileParallelism: false,
  },
});
