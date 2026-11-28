-- ZP-1129: product capture conversation (prompt 1A), confirmed facts with history, per-size charts, and the AI run log.
-- Additive only. Existing AI-made photos become GENERATED; every other photo stays UNKNOWN until the owner says.
-- Rollback (down), after taking a backup:
--   DROP TABLE "ProductCaptureRun"; DROP TABLE "ProductSizeChart"; DROP TABLE "ProductFact";
--   DROP TABLE "ProductCaptureAnswer"; DROP TABLE "ProductCaptureQuestion"; DROP TABLE "ProductCapture";
--   ALTER TABLE "ProductImage" DROP COLUMN "source", DROP COLUMN "view";

-- AlterTable
ALTER TABLE "ProductImage" ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'UNKNOWN',
ADD COLUMN     "view" TEXT;

-- CreateTable
CREATE TABLE "ProductCapture" (
    "id" SERIAL NOT NULL,
    "productId" INTEGER NOT NULL,
    "stage" TEXT NOT NULL DEFAULT 'questions',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "round" INTEGER NOT NULL DEFAULT 0,
    "deferredFields" TEXT[],
    "unknownFields" TEXT[],
    "lastOutput" JSONB,
    "error" TEXT,
    "busySince" TIMESTAMP(3),
    "aiCostCents" INTEGER NOT NULL DEFAULT 0,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductCapture_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductCaptureQuestion" (
    "id" SERIAL NOT NULL,
    "captureId" INTEGER NOT NULL,
    "productId" INTEGER NOT NULL,
    "round" INTEGER NOT NULL,
    "field" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answerType" TEXT NOT NULL,
    "options" JSONB NOT NULL DEFAULT '[]',
    "whyItMatters" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductCaptureQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductCaptureAnswer" (
    "id" SERIAL NOT NULL,
    "questionId" INTEGER NOT NULL,
    "productId" INTEGER NOT NULL,
    "values" JSONB NOT NULL DEFAULT '[]',
    "otherText" TEXT,
    "dontKnow" BOOLEAN NOT NULL DEFAULT false,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductCaptureAnswer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductFact" (
    "id" SERIAL NOT NULL,
    "productId" INTEGER NOT NULL,
    "field" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CONFIRMED',
    "source" TEXT NOT NULL,
    "sourceAnswerId" INTEGER,
    "replacesFactId" INTEGER,
    "supersededAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductFact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductSizeChart" (
    "id" SERIAL NOT NULL,
    "productId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "provenance" TEXT NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'cm',
    "variant" TEXT,
    "batch" TEXT,
    "points" JSONB NOT NULL DEFAULT '[]',
    "rows" JSONB NOT NULL DEFAULT '[]',
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductSizeChart_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductCaptureRun" (
    "id" SERIAL NOT NULL,
    "productId" INTEGER NOT NULL,
    "prompt" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "writer" TEXT,
    "input" JSONB NOT NULL,
    "raw" TEXT,
    "valid" BOOLEAN NOT NULL,
    "errors" JSONB NOT NULL DEFAULT '[]',
    "costCents" INTEGER NOT NULL DEFAULT 0,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductCaptureRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProductCapture_productId_key" ON "ProductCapture"("productId");

-- CreateIndex
CREATE INDEX "ProductCaptureQuestion_productId_round_idx" ON "ProductCaptureQuestion"("productId", "round");

-- CreateIndex
CREATE INDEX "ProductCaptureAnswer_productId_idx" ON "ProductCaptureAnswer"("productId");

-- CreateIndex
CREATE INDEX "ProductFact_productId_field_idx" ON "ProductFact"("productId", "field");

-- CreateIndex
CREATE INDEX "ProductSizeChart_productId_idx" ON "ProductSizeChart"("productId");

-- CreateIndex
CREATE INDEX "ProductCaptureRun_productId_createdAt_idx" ON "ProductCaptureRun"("productId", "createdAt");

-- AddForeignKey
ALTER TABLE "ProductCapture" ADD CONSTRAINT "ProductCapture_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCaptureQuestion" ADD CONSTRAINT "ProductCaptureQuestion_captureId_fkey" FOREIGN KEY ("captureId") REFERENCES "ProductCapture"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCaptureAnswer" ADD CONSTRAINT "ProductCaptureAnswer_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "ProductCaptureQuestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductFact" ADD CONSTRAINT "ProductFact_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductSizeChart" ADD CONSTRAINT "ProductSizeChart_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCaptureRun" ADD CONSTRAINT "ProductCaptureRun_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Photos made by the AI photo step are generated, not originals.
UPDATE "ProductImage" SET "source" = 'GENERATED' WHERE "aiGenerated" = true;

-- One current confirmed fact per product field; a reviewed answer becomes a fact at most once (retry-safe).
CREATE UNIQUE INDEX "ProductFact_current_key" ON "ProductFact"("productId", "field") WHERE "status" = 'CONFIRMED';
CREATE UNIQUE INDEX "ProductFact_answer_key" ON "ProductFact"("productId", "field", "sourceAnswerId") WHERE "sourceAnswerId" IS NOT NULL;
