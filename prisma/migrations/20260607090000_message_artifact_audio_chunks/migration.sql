ALTER TABLE "MessageArtifact"
ADD COLUMN "sequence" INTEGER,
ADD COLUMN "startSec" DOUBLE PRECISION,
ADD COLUMN "endSec" DOUBLE PRECISION,
ADD COLUMN "meta" TEXT;

CREATE INDEX "MessageArtifact_kind_linkId_sequence_idx" ON "MessageArtifact"("kind", "linkId", "sequence");
