-- ZP-1668: what Vyra has to tell an owner about the plan of a website, kept in the business's own database. The key makes each
-- message exist once. Additive; used only where one server runs several businesses. Undo: DROP TABLE "OwnerMessage";
CREATE TABLE "OwnerMessage" (
    "id" SERIAL NOT NULL,
    "key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seenAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "sentBy" TEXT,
    "tries" INTEGER NOT NULL DEFAULT 0,
    "lastProblem" TEXT,
    CONSTRAINT "OwnerMessage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OwnerMessage_sent_check" CHECK (("sentAt" IS NULL) = ("sentBy" IS NULL))
);
CREATE UNIQUE INDEX "OwnerMessage_key_key" ON "OwnerMessage"("key");
