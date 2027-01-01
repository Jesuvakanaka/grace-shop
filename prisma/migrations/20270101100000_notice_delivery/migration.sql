-- ZP-1668: sending Vyra's notices by itself, with every try written down. Additive; used only where one server runs several
-- businesses, and only when a sender is set up. Undo: DROP TABLE "OwnerMessageAttempt"; ALTER TABLE "OwnerMessage" DROP COLUMN "nextTryAt", DROP COLUMN "claimedUntil", DROP COLUMN "escalatedAt", DROP COLUMN "escalatedWhy", DROP COLUMN "skippedAt"; ALTER TABLE "User" DROP COLUMN "email", DROP COLUMN "noticesOptionalOff"; DROP FUNCTION "owner_message_attempt_fixed"();
ALTER TABLE "User" ADD COLUMN "email" TEXT, ADD COLUMN "noticesOptionalOff" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "OwnerMessage" ADD COLUMN "nextTryAt" TIMESTAMP(3), ADD COLUMN "claimedUntil" TIMESTAMP(3), ADD COLUMN "escalatedAt" TIMESTAMP(3), ADD COLUMN "escalatedWhy" TEXT, ADD COLUMN "skippedAt" TIMESTAMP(3);
ALTER TABLE "OwnerMessage" ADD CONSTRAINT "OwnerMessage_escalated_check" CHECK (("escalatedAt" IS NULL) = ("escalatedWhy" IS NULL));
CREATE TABLE "OwnerMessageAttempt" (
    "id" SERIAL NOT NULL,
    "messageId" INTEGER NOT NULL,
    "channel" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "problem" TEXT,
    "by" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OwnerMessageAttempt_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OwnerMessageAttempt_outcome_check" CHECK ("outcome" IN ('SENT', 'FAILED', 'UNKNOWN')),
    CONSTRAINT "OwnerMessageAttempt_problem_check" CHECK (("outcome" = 'SENT') = ("problem" IS NULL))
);
CREATE INDEX "OwnerMessageAttempt_messageId_id_idx" ON "OwnerMessageAttempt"("messageId", "id");
ALTER TABLE "OwnerMessageAttempt" ADD CONSTRAINT "OwnerMessageAttempt_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "OwnerMessage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- One message is delivered at most once by itself.
CREATE UNIQUE INDEX "OwnerMessageAttempt_sent_once" ON "OwnerMessageAttempt"("messageId") WHERE "outcome" = 'SENT';
CREATE FUNCTION "owner_message_attempt_fixed"() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'A try to send a message is never changed or removed.'; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER "OwnerMessageAttempt_fixed" BEFORE UPDATE OR DELETE ON "OwnerMessageAttempt" FOR EACH ROW EXECUTE FUNCTION "owner_message_attempt_fixed"();
