import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { TEST_DATABASE_URL } from "./test-database.js";

/** Applies all migrations to lomi_test once per test run. */
export default function setup(): void {
  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
    cwd: resolve(import.meta.dirname, ".."),
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: "inherit",
  });
}
