-- A manual retry sets "attemptBase" = "attempts" instead of resetting "attempts", so the next
-- attempt number never repeats one already stored in "ExtractionAttempt" (unique per version).
-- AlterTable
ALTER TABLE "DocumentVersion" ADD COLUMN     "attemptBase" INTEGER NOT NULL DEFAULT 0;
