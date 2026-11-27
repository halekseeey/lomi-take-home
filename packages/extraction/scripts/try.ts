// Manual check of the real LLM on one fixture: prints the prompt, the raw response and the
// validateItem result per field. Calls the paid API, so it is never part of the tests.
// Usage: pnpm --filter @lomi/extraction try <fixture-pdf-name> <type>
import { readFile } from "node:fs/promises";
import { documentTypeSchema, getFields, validateItem } from "@lomi/core";
import { loadRepoEnv } from "@lomi/test-utils";
import { LlmSchemaError, createLlmClient, parsePdf } from "#src/index.js";
import { pdfPath } from "./fixture-paths.js";

const [pdfName, typeArg] = process.argv.slice(2);
const type = documentTypeSchema.safeParse(typeArg);
if (!pdfName || !type.success) {
  console.error(`Usage: pnpm --filter @lomi/extraction try <fixture-pdf-name> <${documentTypeSchema.options.join("|")}>`);
  process.exit(2);
}

loadRepoEnv();
const fields = getFields(type.data);
const text = await parsePdf(await readFile(pdfPath(pdfName)));
// Always the real provider, whatever LLM_PROVIDER says: checking real answers is the point.
const llm = createLlmClient({ ...process.env, LLM_PROVIDER: "anthropic" });

const section = (title: string) => console.log(`\n===== ${title} =====`);

try {
  const result = await llm.extract({ type: type.data, fields, text });

  section(`system prompt (${result.promptVersion}, ${result.prompt.system.length} chars)`);
  console.log(result.prompt.system);
  section(`user message (${result.prompt.user.length} chars)`);
  console.log(result.prompt.user);
  section(`raw response (model ${result.model})`);
  console.log(JSON.stringify(result.raw, null, 2));
  section("validateItem per field");
  for (const [i, def] of fields.entries()) {
    const item = result.items[i]!;
    const outcome = validateItem(item, def.type, text);
    if (outcome.kind === "value") {
      console.log(`${def.field} (${def.type}): ${outcome.value}\n    evidence: ${outcome.evidence}`);
    } else {
      console.log(`${def.field} (${def.type}): GAP, ${outcome.reason}\n    llm said: ${JSON.stringify(item)}`);
    }
  }
} catch (error) {
  section("error");
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : error);
  if (error instanceof LlmSchemaError) {
    section("raw response");
    console.error(JSON.stringify(error.raw, null, 2));
  }
  process.exitCode = 1;
}
