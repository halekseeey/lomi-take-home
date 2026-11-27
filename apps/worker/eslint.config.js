import base, { importPathPatterns, noFixturesPattern, noTestUtilsPattern } from "@lomi/eslint-config";

/** Base rules; worker source additionally may not import from fixtures/. */
export default [
  ...base,
  {
    files: ["src/**/*.ts"],
    ignores: ["src/**/*.test.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [...importPathPatterns, noTestUtilsPattern, noFixturesPattern] }],
    },
  },
];
