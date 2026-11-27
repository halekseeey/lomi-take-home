import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

import base from "./index.js";

/** Flat config for the React app: base rules plus browser globals and hooks rules. */
export default tseslint.config(
  ...base,
  reactHooks.configs.flat.recommended,
  {
    languageOptions: {
      globals: globals.browser,
    },
  },
);
