CREATE TABLE "PosBasket" (
  id TEXT PRIMARY KEY,
  "shopKey" TEXT NOT NULL,
  "operatorId" INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  lines JSONB NOT NULL CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 100),
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "PosBasket_shopKey_operatorId_updatedAt_idx" ON "PosBasket" ("shopKey","operatorId","updatedAt");
