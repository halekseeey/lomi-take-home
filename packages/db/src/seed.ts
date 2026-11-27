import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentType } from "#src/generated/client.js";
import type { PrismaClient } from "#src/generated/client.js";
import { REPO_ROOT, loadRootEnv } from "./load-env.js";

interface ManifestVersion {
  version: number;
  file: string;
}

interface ManifestDocument {
  id: string;
  type: DocumentType;
  title: string;
  versions: ManifestVersion[];
}

/** Row count of every table, printed after seeding and asserted by the seed tests. */
export interface TableCounts {
  documents: number;
  documentVersions: number;
  extractionAttempts: number;
  extractedValues: number;
  reviews: number;
}

function isDocumentType(value: unknown): value is DocumentType {
  return typeof value === "string" && (Object.values(DocumentType) as string[]).includes(value);
}

function parseManifest(raw: unknown): ManifestDocument[] {
  if (!Array.isArray(raw)) throw new Error("documents.json must be an array");
  return raw.map((entry: unknown, index) => {
    const doc = entry as Partial<ManifestDocument> | null;
    if (
      !doc ||
      typeof doc.id !== "string" ||
      typeof doc.title !== "string" ||
      !isDocumentType(doc.type) ||
      !Array.isArray(doc.versions)
    ) {
      throw new Error(`documents.json: invalid entry at index ${index}`);
    }
    return { id: doc.id, type: doc.type, title: doc.title, versions: doc.versions };
  });
}

/**
 * Idempotent seed. For every manifest document: upsert the Document by its manifest id and
 * create version 1 only if it is missing. Versions above 1 in the manifest are deliberately
 * not seeded (they exist to exercise re-extraction). Jobs are not enqueued here; the worker's
 * reconciler picks up `queued` versions.
 */
export async function seed(client: PrismaClient, fixturesDir: string): Promise<void> {
  const manifestPath = resolve(fixturesDir, "documents.json");
  const manifest = parseManifest(JSON.parse(await readFile(manifestPath, "utf8")));

  for (const doc of manifest) {
    const v1 = doc.versions.find((v) => v.version === 1);
    if (!v1) throw new Error(`${doc.id}: manifest has no version 1`);

    // Read before touching the database so a missing file fails the seed early.
    const pdf = await readFile(resolve(fixturesDir, v1.file));
    const fileSha256 = createHash("sha256").update(pdf).digest("hex");

    await client.$transaction(async (tx) => {
      // Empty updates make both upserts "create if missing": existing rows are not rewritten,
      // and an existing version, whatever its status, is never touched.
      await tx.document.upsert({
        where: { id: doc.id },
        create: { id: doc.id, type: doc.type, title: doc.title },
        update: {},
      });
      await tx.documentVersion.upsert({
        where: { documentId_version: { documentId: doc.id, version: 1 } },
        create: {
          documentId: doc.id,
          version: 1,
          fileName: basename(v1.file),
          fileSha256,
          pdf,
          status: "queued",
        },
        update: {},
      });
    });
  }
}

/** Counts rows in all five tables in parallel. */
export async function countTables(client: PrismaClient): Promise<TableCounts> {
  const [documents, documentVersions, extractionAttempts, extractedValues, reviews] =
    await Promise.all([
      client.document.count(),
      client.documentVersion.count(),
      client.extractionAttempt.count(),
      client.extractedValue.count(),
      client.review.count(),
    ]);
  return { documents, documentVersions, extractionAttempts, extractedValues, reviews };
}

async function main(): Promise<void> {
  loadRootEnv();
  const fixturesDir = resolve(process.env.FIXTURES_DIR ?? resolve(REPO_ROOT, "fixtures"));
  // Imported after loadRootEnv(): the client singleton reads DATABASE_URL at import time.
  const { prisma } = await import("./client.js");
  try {
    await seed(prisma, fixturesDir);
    console.log(`Seeded from ${fixturesDir}`);
    console.table(await countTables(prisma));
  } finally {
    await prisma.$disconnect();
  }
}

// Run only when executed directly (tsx src/seed.ts), not when imported by tests.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
