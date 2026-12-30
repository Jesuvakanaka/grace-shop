-- ZP-1667, ZP-1666: what the owner agreed to, with the price on the screen then, and a request for AI credits.
-- Additive; used only where one server runs several businesses.
-- Undo: DROP TABLE "ServiceAgreement"; DROP TABLE "StudioCreditRequest"; DROP FUNCTION agreement_is_final(); DROP FUNCTION credit_request_only_ends();
CREATE TABLE "ServiceAgreement" (
    "id" SERIAL NOT NULL,
    "service" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "price" TEXT NOT NULL,
    "agreedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ServiceAgreement_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ServiceAgreement_service_idx" ON "ServiceAgreement"("service");
CREATE FUNCTION agreement_is_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'What an owner agreed to is never edited or removed'; END $$;
CREATE TRIGGER "ServiceAgreement_final" BEFORE UPDATE OR DELETE ON "ServiceAgreement" FOR EACH ROW EXECUTE FUNCTION agreement_is_final();

CREATE TABLE "StudioCreditRequest" (
    "id" SERIAL NOT NULL,
    "credits" INTEGER NOT NULL,
    "askedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "ending" TEXT,
    CONSTRAINT "StudioCreditRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StudioCreditRequest_credits_check" CHECK ("credits" > 0),
    CONSTRAINT "StudioCreditRequest_ending_check" CHECK (("endedAt" IS NULL) = ("ending" IS NULL) AND ("ending" IS NULL OR "ending" IN ('ADDED', 'TAKEN_BACK')))
);
CREATE UNIQUE INDEX "StudioCreditRequest_one_open" ON "StudioCreditRequest" ((true)) WHERE "endedAt" IS NULL;
CREATE FUNCTION credit_request_only_ends() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD."endedAt" IS NOT NULL OR (NEW."id", NEW."credits", NEW."askedBy", NEW."createdAt") IS DISTINCT FROM (OLD."id", OLD."credits", OLD."askedBy", OLD."createdAt") THEN
    RAISE EXCEPTION 'A request for credits can only be ended';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "StudioCreditRequest_only_ends" BEFORE UPDATE OR DELETE ON "StudioCreditRequest" FOR EACH ROW EXECUTE FUNCTION credit_request_only_ends();
