BEGIN;
-- CreateEnum
CREATE TYPE "PaymentChannel" AS ENUM ('CASH', 'BANK', 'ECOCASH', 'CARD_CLEARING', 'CREDIT');

-- CreateEnum
CREATE TYPE "AllocationState" AS ENUM ('PENDING', 'CONFIRMED', 'FAILED');

-- CreateTable
CREATE TABLE "PaymentAccount" (
    "id" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "channel" "PaymentChannel" NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',

    CONSTRAINT "PaymentAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalePayment" (
    "id" SERIAL NOT NULL,
    "saleId" INTEGER NOT NULL,
    "accountId" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "state" "AllocationState" NOT NULL DEFAULT 'PENDING',
    "requestKey" TEXT NOT NULL,
    "providerReference" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalePayment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAccount_code_key" ON "PaymentAccount"("code");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAccount_id_currency_key" ON "PaymentAccount"("id", "currency");

-- CreateIndex
CREATE UNIQUE INDEX "SalePayment_requestKey_key" ON "SalePayment"("requestKey");

-- CreateIndex
CREATE INDEX "SalePayment_saleId_idx" ON "SalePayment"("saleId");

-- CreateIndex
CREATE UNIQUE INDEX "SalePayment_accountId_providerReference_key" ON "SalePayment"("accountId", "providerReference");

-- AddForeignKey
ALTER TABLE "SalePayment" ADD CONSTRAINT "SalePayment_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalePayment" ADD CONSTRAINT "SalePayment_accountId_currency_fkey" FOREIGN KEY ("accountId", "currency") REFERENCES "PaymentAccount"("id", "currency") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "PaymentAccount"
  ADD CHECK (currency = 'USD'),
  ADD CHECK (code ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$');

ALTER TABLE "SalePayment"
  ADD CHECK ("amountCents" > 0),
  ADD CHECK ("requestKey" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  ADD CHECK ("providerReference" IS NULL OR
    ("providerReference" = btrim("providerReference") AND length("providerReference") BETWEEN 1 AND 128));

COMMIT;
