import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/client.js";
import { REPO_ROOT } from "../src/load-env.js";
import { countTables, seed } from "../src/seed.js";

const fixturesDir = resolve(process.env.FIXTURES_DIR ?? resolve(REPO_ROOT, "fixtures"));

describe("seed", () => {
  it("seeds exactly 3 documents with a queued version 1 each, and is idempotent", async () => {
    await seed(prisma, fixturesDir);
    await seed(prisma, fixturesDir);

    const documents = await prisma.document.findMany({ orderBy: { id: "asc" } });
    expect(documents.map((d) => d.id)).toEqual([
      "doc-invoice-001",
      "doc-lease-001",
      "doc-report-001",
    ]);

    const versions = await prisma.documentVersion.findMany();
    expect(versions).toHaveLength(3);
    for (const version of versions) {
      expect(version.version).toBe(1);
      expect(version.status).toBe("queued");
      expect(version.fileSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(version.fileName).toMatch(/\.pdf$/);
      expect(version.pdf.length).toBeGreaterThan(0);
      expect(version.attempts).toBe(0);
    }

    // The invoice manifest also lists v2; it must not be seeded.
    const invoiceVersions = await prisma.documentVersion.count({
      where: { documentId: "doc-invoice-001" },
    });
    expect(invoiceVersions).toBe(1);

    expect(await countTables(prisma)).toEqual({
      documents: 3,
      documentVersions: 3,
      extractionAttempts: 0,
      extractedValues: 0,
      reviews: 0,
    });
  });

  it("never touches a version that already exists, whatever its status", async () => {
    await seed(prisma, fixturesDir);
    await prisma.documentVersion.updateMany({
      where: { documentId: "doc-lease-001" },
      data: { status: "extracted", attempts: 1, parsedText: "kept" },
    });

    await seed(prisma, fixturesDir);

    const version = await prisma.documentVersion.findUniqueOrThrow({
      where: { documentId_version: { documentId: "doc-lease-001", version: 1 } },
    });
    expect(version.status).toBe("extracted");
    expect(version.attempts).toBe(1);
    expect(version.parsedText).toBe("kept");
  });
});
