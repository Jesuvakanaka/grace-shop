BEGIN;
-- Keep product writers out until both the backfill and compatibility triggers exist.
LOCK TABLE "Product" IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE IF NOT EXISTS "ProductVariant" (
  id SERIAL PRIMARY KEY,
  "productId" INTEGER NOT NULL REFERENCES "Product"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  sku TEXT NOT NULL UNIQUE CHECK (sku ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$'),
  "labelCode" TEXT NOT NULL UNIQUE CHECK ("labelCode" ~ '^V:[A-Z0-9][A-Z0-9._-]{0,61}$'),
  colour TEXT,
  size TEXT,
  "isDefault" BOOLEAN NOT NULL DEFAULT FALSE,
  "sellingPriceUsd" DECIMAL(14,2) CHECK ("sellingPriceUsd" >= 0 AND "sellingPriceUsd" <> 'NaN'),
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  CHECK (colour IS NULL OR (colour = btrim(colour) AND colour <> '')),
  CHECK (size IS NULL OR (size = btrim(size) AND size <> '')),
  CHECK (CASE WHEN "isDefault" THEN
    colour IS NULL AND size IS NULL AND sku = 'BASE-' || "productId"
      AND "labelCode" = 'V:BASE-' || "productId" AND "sellingPriceUsd" IS NULL
    ELSE (colour IS NOT NULL OR size IS NOT NULL)
      AND sku NOT LIKE 'BASE-%' AND "labelCode" NOT LIKE 'V:BASE-%' END)
);
CREATE INDEX IF NOT EXISTS "ProductVariant_productId_idx" ON "ProductVariant" ("productId");
CREATE UNIQUE INDEX IF NOT EXISTS "ProductVariant_options_key"
  ON "ProductVariant" ("productId", lower(coalesce(colour,'')), lower(coalesce(size,'')));

INSERT INTO "ProductVariant" ("productId", sku, "labelCode", "isDefault", quantity)
SELECT id, 'BASE-' || id, 'V:BASE-' || id, TRUE, "currentQuantity" FROM "Product" p
WHERE NOT EXISTS (SELECT 1 FROM "ProductVariant" v WHERE v."productId" = p.id AND v."isDefault");

CREATE OR REPLACE FUNCTION pos_product_stock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO "ProductVariant" ("productId", sku, "labelCode", "isDefault", quantity)
    VALUES (NEW.id, 'BASE-' || NEW.id, 'V:BASE-' || NEW.id, TRUE, NEW."currentQuantity");
  ELSIF NEW."currentQuantity" <> (SELECT sum(quantity) FROM "ProductVariant" WHERE "productId" = NEW.id) THEN
    -- Old Daily Log can only unambiguously change unsplit products.
    IF EXISTS (SELECT 1 FROM "ProductVariant" WHERE "productId" = NEW.id AND NOT "isDefault") THEN
      RAISE EXCEPTION 'Choose a variant to change stock for product %', NEW.id;
    END IF;
    UPDATE "ProductVariant" SET quantity = NEW."currentQuantity" WHERE "productId" = NEW.id AND "isDefault";
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER pos_product_stock AFTER INSERT OR UPDATE OF "currentQuantity" ON "Product"
  FOR EACH ROW EXECUTE FUNCTION pos_product_stock();

CREATE OR REPLACE FUNCTION pos_variant_stock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent_id INTEGER := CASE WHEN TG_OP = 'DELETE' THEN OLD."productId" ELSE NEW."productId" END;
  total INTEGER;
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD."productId", OLD."isDefault", OLD.sku, OLD."labelCode")
      IS DISTINCT FROM (NEW."productId", NEW."isDefault", NEW.sku, NEW."labelCode") THEN
    RAISE EXCEPTION 'Variant identity is permanent';
  END IF;
  -- Serialize refreshes and read the sum after obtaining the parent lock.
  PERFORM 1 FROM "Product" WHERE id = parent_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF; -- parent cascade
  IF TG_OP = 'DELETE' AND (OLD."isDefault" OR OLD.quantity <> 0) THEN
    RAISE EXCEPTION 'Cannot remove default or stocked variant';
  END IF;
  SELECT sum(quantity) INTO total FROM "ProductVariant" WHERE "productId" = parent_id;
  UPDATE "Product" SET "currentQuantity" = total
    WHERE id = parent_id AND "currentQuantity" <> total;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER pos_variant_stock AFTER INSERT OR UPDATE OR DELETE ON "ProductVariant"
  FOR EACH ROW EXECUTE FUNCTION pos_variant_stock();

COMMIT;
