import { repoPath } from "@lomi/test-utils";
import { describe, expect, it } from "vitest";
import { prisma } from "#src/client.js";
import { seed } from "#src/seed.js";

describe("ExtractionAttempt", () => {
  it("stores the prompt version, the system prompt and the user message separately", async () => {
    await seed(prisma, repoPath("fixtures"));
    const version = await prisma.documentVersion.findUniqueOrThrow({
      where: { documentId_version: { documentId: "doc-invoice-001", version: 1 } },
    });

    const { id } = await prisma.extractionAttempt.create({
      data: {
        versionId: version.id,
        attempt: 1,
        model: "fake",
        promptVersion: "v1",
        systemPrompt: "Rules and fields",
        prompt: "<document>\nInvoice Number: INV-2025-0847\n</document>",
      },
    });

    expect(await prisma.extractionAttempt.findUniqueOrThrow({ where: { id } })).toMatchObject({
      promptVersion: "v1",
      systemPrompt: "Rules and fields",
      prompt: "<document>\nInvoice Number: INV-2025-0847\n</document>",
      outcome: "running",
      rawResponse: null,
    });
  });
});
