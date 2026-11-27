import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

/**
 * no-restricted-imports patterns for the import rules in .cursor/rules/code-style.mdc: relative
 * imports only within the same folder, other folders through "#..." subpath imports, other
 * packages only by package name. Exported because a later flat-config entry for
 * no-restricted-imports replaces these options instead of merging them, so a package that adds
 * its own patterns must include these.
 */
export const importPathPatterns = [
  {
    regex: "^(\\.\\.(/|$)|\\./.*/)",
    message: 'Relative imports only within the same folder ("./x.js"); use "#src/*" (package.json "imports") for other folders.',
  },
  {
    regex: "^@lomi/[^/]+/(src|dist|test|scripts|prisma|node_modules)(/|$)",
    message: "Import another package by its name or an exported subpath, never a path into it.",
  },
];

/** Keeps the dev-only @lomi/test-utils out of production code; see importPathPatterns for why it is exported. */
export const noTestUtilsPattern = {
  group: ["@lomi/test-utils", "@lomi/test-utils/*"],
  message: "@lomi/test-utils is dev-only; import it from tests and scripts, never from src/.",
};

/**
 * Keeps the assignment's fixtures/ out of production code, so deployable images never need
 * the folder. Matches any import path with a "fixtures" segment, relative or "#fixtures/*".
 */
export const noFixturesPattern = {
  regex: "(^|[/#])fixtures(/|$)",
  message: "Production code never imports from fixtures/; only tests, scripts and the seed read it.",
};

const sourceFiles = "{ts,tsx,js,mjs,mts}";

/** Base flat config for Node packages and apps. */
export default tseslint.config(
  { ignores: ["dist/**", "coverage/**", ".turbo/**"] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    languageOptions: {
      globals: globals.node,
    },
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "no-restricted-imports": ["error", { patterns: importPathPatterns }],
    },
  },
  {
    files: [`src/**/*.${sourceFiles}`],
    ignores: [`src/**/*.test.${sourceFiles}`],
    rules: {
      "no-restricted-imports": ["error", { patterns: [...importPathPatterns, noTestUtilsPattern] }],
    },
  },
);
