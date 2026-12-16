CREATE TABLE "PosAuditEvent" (
  "id" SERIAL PRIMARY KEY,
  "shopKey" TEXT NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actorId" INTEGER NOT NULL,
  "actor" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "reason" TEXT NOT NULL CHECK (length(trim("reason")) > 0),
  "before" JSONB NOT NULL,
  "after" JSONB NOT NULL,
  "requestId" INTEGER REFERENCES "PosAuditEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CHECK (("role" = 'STAFF' AND "action" = 'DISCOUNT_REQUESTED') OR
         ("role" = 'OWNER' AND "action" IN ('DISCOUNT_APPROVED','DISCOUNT_DECLINED','PRICE_CHANGED','REFUND','TILL_CLOSED','STOCK_ADJUSTED'))),
  CHECK (("requestId" IS NOT NULL) = ("action" IN ('DISCOUNT_APPROVED','DISCOUNT_DECLINED')))
);
CREATE UNIQUE INDEX "PosAuditEvent_requestId_key" ON "PosAuditEvent"("requestId");
CREATE INDEX "PosAuditEvent_shopKey_id_idx" ON "PosAuditEvent"("shopKey","id");

CREATE FUNCTION protect_pos_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'POS audit history is append-only';
  END IF;
  IF NEW."requestId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "PosAuditEvent" r WHERE r.id = NEW."requestId"
      AND r."shopKey" = NEW."shopKey" AND r."actorId" <> NEW."actorId"
      AND r.action = 'DISCOUNT_REQUESTED' AND r.reference = NEW.reference
      AND r."before" = NEW."before" AND r."after" = NEW."after"
  ) THEN
    RAISE EXCEPTION 'Invalid POS approval';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER pos_audit_insert BEFORE INSERT ON "PosAuditEvent"
FOR EACH ROW EXECUTE FUNCTION protect_pos_history();
CREATE TRIGGER pos_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON "PosAuditEvent"
FOR EACH STATEMENT EXECUTE FUNCTION protect_pos_history();
