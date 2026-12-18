ALTER TABLE "PosReceipt" ADD COLUMN "tenderCents" INTEGER CHECK ("tenderCents" >= 0);
ALTER TABLE "PosSplit" ADD COLUMN "tenderCents" INTEGER CHECK ("tenderCents" >= 0);
ALTER TABLE "PosSaleSnapshot" ADD COLUMN "productName" TEXT;
