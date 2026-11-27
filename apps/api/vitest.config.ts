import { testDatabaseUrl } from "@lomi/test-utils";
import { defineConfig } from "vitest/config";

/** Integration tests against lomi_test and a local Redis, one file at a time. */
export default defineConfig({
  test: {
    // The @lomi/db client singleton reads DATABASE_URL, so point it at lomi_test.
    env: { DATABASE_URL: testDatabaseUrl() },
    globalSetup: ["./test/global-setup.ts"],
    setupFiles: ["./test/setup.ts"],
    // All files share one database and truncate it between tests.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
