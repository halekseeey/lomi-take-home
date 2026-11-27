import base from "@lomi/eslint-config";

/** Base rules; the Prisma-generated client is not ours to lint. */
export default [{ ignores: ["src/generated/**"] }, ...base];
