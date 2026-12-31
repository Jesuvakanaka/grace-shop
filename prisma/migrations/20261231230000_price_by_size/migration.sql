-- ZP-981: a size or colour of a product may cost more or less than the product. Kept as a difference, so that a
-- website with its own price for the product adds the same amount. A row may now be there for its price alone:
-- its quantity is then empty, which means "not counted" (the product keeps its one number).
ALTER TABLE "ProductVariant" ALTER COLUMN "quantity" DROP NOT NULL, ALTER COLUMN "quantity" DROP DEFAULT;
ALTER TABLE "ProductVariant" ADD COLUMN "priceDiffUsd" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- ZP-1331: a price is part of what a website approved. A change of such a difference by anybody but an approver
-- takes the product off the websites that show it, until the owner or a manager has looked, exactly as a change of
-- the product's details does (vyra_offer_needs_approval). An approver says so with set_config('vyra.approver', ...).
CREATE FUNCTION vyra_variant_price_needs_approval() RETURNS trigger AS $$
DECLARE product INTEGER; was NUMERIC := 0; now NUMERIC := 0;
BEGIN
  IF coalesce(current_setting('vyra.approver', true), '') <> '' THEN RETURN NULL; END IF;
  IF TG_OP <> 'INSERT' THEN product := OLD."productId"; was := OLD."priceDiffUsd"; END IF;
  IF TG_OP <> 'DELETE' THEN product := NEW."productId"; now := NEW."priceDiffUsd"; END IF;
  IF was = now THEN RETURN NULL; END IF;
  WITH hit AS (
    UPDATE "WebsiteOffer" SET live = false, "needsApproval" = true, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "productId" = product AND live RETURNING "websiteId", title, "priceUsd", "imageKeys"
  )
  INSERT INTO "WebsiteOfferEvent" ("websiteId", "productId", kind, shown, reason, by)
  SELECT "websiteId", product, 'NEEDS_APPROVAL', jsonb_build_object('title', title, 'priceUsd', "priceUsd", 'imageKeys', to_jsonb("imageKeys")), 'prices',
         coalesce((SELECT "updatedBy" FROM "Product" WHERE id = product), 'somebody')
  FROM hit;
  RETURN NULL;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER vyra_variant_price_needs_approval AFTER INSERT OR UPDATE OR DELETE ON "ProductVariant" FOR EACH ROW EXECUTE FUNCTION vyra_variant_price_needs_approval();
