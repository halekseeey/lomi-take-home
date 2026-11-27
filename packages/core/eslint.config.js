import base, { importPathPatterns, noTestUtilsPattern } from "@lomi/eslint-config";

/** Base rules plus the purity rules: packages/core/src has no database, queue, filesystem or network. */
export default [
  ...base,
  {
    files: ["src/**/*.ts"],
    ignores: ["src/**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...importPathPatterns,
            {
              group: ["node:*", "fs", "fs/*", "path", "net", "http", "https", "child_process"],
              message: "packages/core must not do IO.",
            },
            {
              group: ["@prisma/*", "@lomi/db", "@lomi/queue", "@lomi/extraction", "bullmq", "ioredis"],
              message: "packages/core must not depend on infrastructure.",
            },
            {
              group: ["**/fixtures/**"],
              message: "fixtures/ is assignment input; production code never imports it.",
            },
            noTestUtilsPattern,
          ],
        },
      ],
    },
  },
];
