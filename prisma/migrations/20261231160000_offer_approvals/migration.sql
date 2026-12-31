-- ZP-1331: a website shows a product only as its owner or a manager approved it. When the product's own details change
-- without an approver, every website that shows it takes it off until somebody approves it again. Additive.
ALTER TABLE "WebsiteOffer" ADD COLUMN "needsApproval" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "approvedAt" TIMESTAMP(3),
  ADD COLUMN "approvedBy" TEXT;
-- What is on show today was put there by its owner.
UPDATE "WebsiteOffer" SET "approvedAt" = "updatedAt", "approvedBy" = "updatedBy" WHERE live;

CREATE TABLE "WebsiteOfferEvent" (
  "id" SERIAL NOT NULL,
  "websiteId" TEXT NOT NULL,
  "productId" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "shown" JSONB NOT NULL,
  "reason" TEXT,
  "by" TEXT NOT NULL,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WebsiteOfferEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WebsiteOfferEvent_kind_check" CHECK ("kind" IN ('APPROVED', 'WITHDRAWN', 'NEEDS_APPROVAL', 'ROLLED_BACK'))
);
CREATE INDEX "WebsiteOfferEvent_websiteId_productId_id_idx" ON "WebsiteOfferEvent"("websiteId", "productId", "id");
ALTER TABLE "WebsiteOfferEvent" ADD CONSTRAINT "WebsiteOfferEvent_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- What is on show today is the first entry of its history, so that the owner can go back to it.
INSERT INTO "WebsiteOfferEvent" ("websiteId", "productId", "kind", "shown", "by", "at")
SELECT o."websiteId", o."productId", 'APPROVED', jsonb_build_object('title', o."title", 'priceUsd', o."priceUsd", 'imageKeys', to_jsonb(o."imageKeys"),
  'facts', jsonb_build_object('publicDescription', p."publicDescription", 'sizes', p."sizes", 'colours', p."colours", 'fitNote', p."fitNote", 'fabric', p."fabric", 'care', p."care", 'specs', p."specs",
    'sizeChart', p."sizeChart", 'categoryId', p."categoryId", 'listingType', p."listingType", 'preorderShipFrom', p."preorderShipFrom", 'preorderShipTo', p."preorderShipTo")),
  COALESCE(o."updatedBy", 'owner'), o."updatedAt"
FROM "WebsiteOffer" o JOIN "Product" p ON p."id" = o."productId" WHERE o.live;

-- Whatever part of the program changes a product, this sees it. A change made by an approver says so first, in its own
-- transaction: SELECT set_config('vyra.approver', <name>, true). Stock and cost are not among the details: selling changes stock.
CREATE FUNCTION vyra_offer_needs_approval() RETURNS trigger AS $$
DECLARE why TEXT := '';
BEGIN
  IF coalesce(current_setting('vyra.approver', true), '') <> '' THEN RETURN NEW; END IF;
  IF NEW."publicDescription" IS DISTINCT FROM OLD."publicDescription" THEN why := why || 'description,'; END IF;
  IF NEW."sizes" IS DISTINCT FROM OLD."sizes" OR NEW."sizeChart"::text IS DISTINCT FROM OLD."sizeChart"::text THEN why := why || 'sizes,'; END IF;
  IF NEW."colours" IS DISTINCT FROM OLD."colours" THEN why := why || 'colours,'; END IF;
  IF NEW."fitNote" IS DISTINCT FROM OLD."fitNote" OR NEW."fabric" IS DISTINCT FROM OLD."fabric" OR NEW."care" IS DISTINCT FROM OLD."care" THEN why := why || 'details,'; END IF;
  IF NEW."specs"::text IS DISTINCT FROM OLD."specs"::text THEN why := why || 'specifications,'; END IF;
  IF NEW."categoryId" IS DISTINCT FROM OLD."categoryId" THEN why := why || 'category,'; END IF;
  IF NEW."listingType" IS DISTINCT FROM OLD."listingType" OR NEW."preorderShipFrom" IS DISTINCT FROM OLD."preorderShipFrom" OR NEW."preorderShipTo" IS DISTINCT FROM OLD."preorderShipTo" THEN why := why || 'availability,'; END IF;
  IF why = '' THEN RETURN NEW; END IF;
  WITH hit AS (
    UPDATE "WebsiteOffer" SET live = false, "needsApproval" = true, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "productId" = NEW.id AND live RETURNING "websiteId", title, "priceUsd", "imageKeys"
  )
  INSERT INTO "WebsiteOfferEvent" ("websiteId", "productId", kind, shown, reason, by)
  SELECT "websiteId", NEW.id, 'NEEDS_APPROVAL', jsonb_build_object('title', title, 'priceUsd', "priceUsd", 'imageKeys', to_jsonb("imageKeys")), rtrim(why, ','), coalesce(NEW."updatedBy", 'somebody')
  FROM hit;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER vyra_offer_needs_approval AFTER UPDATE ON "Product" FOR EACH ROW EXECUTE FUNCTION vyra_offer_needs_approval();
