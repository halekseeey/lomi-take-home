import { defineConfig } from "vitest/config";

/** One file, one test at a time: every test restarts or kills parts of the same stack. */
export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.ts"],
    fileParallelism: false,
    sequence: { concurrent: false },
    // Every test name with its result and time, and progress lines that appear as they happen.
    reporters: ["verbose"],
    disableConsoleIntercept: true,
    // Recovery waits for a 60 s lease and a 15 s reconcile tick; the retry test also waits for backoff.
    testTimeout: 240_000,
    hookTimeout: 240_000,
  },
});
