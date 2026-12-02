-- AlterTable
ALTER TABLE "Recording" ADD COLUMN     "audioKey" TEXT,
ADD COLUMN     "transcript" JSONB,
ADD COLUMN     "transcriptError" TEXT,
ADD COLUMN     "transcriptStatus" TEXT;
