import { extractionItemSchema, type ExtractionItem, type FieldDef } from "@lomi/core";
import { z } from "zod";

const nullableString = (description: string) => ({ type: ["string", "null"], description });

/**
 * JSON Schema of the model's answer: `{ fields: [{ field, value, evidence, notFoundReason }] }`,
 * with `field` limited to the expected names. Structured outputs accept only `minItems` 0 or 1
 * and no `maxItems`, so "one entry per field" is stated in the prompt and enforced by
 * parseExtraction instead.
 */
export function extractionJsonSchema(fields: readonly FieldDef[]) {
  return {
    type: "object",
    properties: {
      fields: {
        type: "array",
        description: "Exactly one entry for each expected field.",
        minItems: 1,
        items: {
          type: "object",
          properties: {
            field: { type: "string", enum: fields.map((f) => f.field) },
            value: nullableString("Value in the format for the field's type, or null if the field is absent."),
            evidence: nullableString(
              "Full line or sentence that contains the value, copied character for character, or null if absent.",
            ),
            notFoundReason: nullableString("Why the field is absent, or null if a value is given."),
          },
          required: ["field", "value", "evidence", "notFoundReason"],
          additionalProperties: false,
        },
      },
    },
    required: ["fields"],
    additionalProperties: false,
  };
}

/** Outcome of parseExtraction: items in expected-field order, or a readable list of problems. */
export type ExtractionParseResult = { success: true; items: ExtractionItem[] } | { success: false; error: string };

/** notFoundReason of the item parseExtraction fills in for a field the model left out. */
export const MISSING_ENTRY_REASON = "model returned no entry for this field";

/**
 * Checks the model's parsed JSON answer with the item schema from @lomi/core. A field the model
 * left out becomes an item with null value and evidence, so validateItem turns it into a gap
 * and the other fields still reach the reviewer. An empty list, a repeated field, an unknown
 * field name or a broken structure is an error: the answer cannot be trusted as a whole, and a
 * fresh attempt is the right response. "Not found" is answered per field with a
 * notFoundReason, never by sending no entries.
 */
export function parseExtraction(output: unknown, fields: readonly FieldDef[]): ExtractionParseResult {
  const names = fields.map((f) => f.field);
  const schema = z
    .object({ fields: z.array(extractionItemSchema.extend({ field: z.enum(names) })) })
    .superRefine(({ fields: items }, ctx) => {
      if (items.length === 0) {
        ctx.addIssue({ code: "custom", path: ["fields"], message: "the model returned no entries" });
      }
      for (const name of names) {
        const count = items.filter((item) => item.field === name).length;
        if (count <= 1) continue;
        ctx.addIssue({ code: "custom", path: ["fields"], message: `field "${name}" appears ${count} times` });
      }
    });

  const parsed = schema.safeParse(output);
  if (!parsed.success) return { success: false, error: z.prettifyError(parsed.error) };

  const byName = new Map<string, ExtractionItem>(parsed.data.fields.map((item) => [item.field, item]));
  const items = names.map(
    (field) => byName.get(field) ?? { field, value: null, evidence: null, notFoundReason: MISSING_ENTRY_REASON },
  );
  return { success: true, items };
}
