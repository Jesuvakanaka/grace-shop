ALTER TABLE "DebtorTransaction"
  ADD COLUMN "accountId" INTEGER REFERENCES "PaymentAccount"(id) ON DELETE RESTRICT,
  ADD COLUMN "journalId" INTEGER UNIQUE REFERENCES "JournalEntry"(id) ON DELETE RESTRICT,
  ADD COLUMN "requestKey" TEXT UNIQUE,
  ADD COLUMN "providerReference" TEXT,
  ADD UNIQUE ("accountId", "providerReference"),
  ADD CONSTRAINT "collection_fields" CHECK (
    ("accountId" IS NULL AND "journalId" IS NULL AND "requestKey" IS NULL AND "providerReference" IS NULL)
    OR ("transactionType" = 'PAYMENT' AND "accountId" IS NOT NULL AND "journalId" IS NOT NULL AND "requestKey" IS NOT NULL)
  );
