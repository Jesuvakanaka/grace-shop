CREATE TABLE "PosSplit" (
  id TEXT PRIMARY KEY,
  "shopKey" TEXT NOT NULL,
  "operatorId" INTEGER NOT NULL,
  lines JSONB NOT NULL,
  "debtorId" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "saleId" INTEGER UNIQUE
);
CREATE INDEX "PosSplit_shopKey_operatorId_createdAt_idx" ON "PosSplit" ("shopKey","operatorId","createdAt");
CREATE TABLE "PosSplitPart" (
  "splitId" TEXT NOT NULL REFERENCES "PosSplit"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  channel "PaymentChannel" NOT NULL,
  "amountCents" INTEGER NOT NULL CHECK ("amountCents" > 0),
  "providerReference" TEXT,
  "verifiedAt" TIMESTAMP(3),
  PRIMARY KEY ("splitId",channel),
  UNIQUE (channel,"providerReference"),
  CHECK ((channel IN ('CASH','CREDIT')) = ("providerReference" IS NULL))
);
