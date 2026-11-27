-- No defaults: no code writes ExtractionAttempt rows before this migration, so the table is empty.
-- "prompt" keeps its name and now holds only the user message (the document text).
-- AlterTable
ALTER TABLE "ExtractionAttempt" ADD COLUMN     "promptVersion" TEXT NOT NULL,
ADD COLUMN     "systemPrompt" TEXT NOT NULL;
