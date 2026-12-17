BEGIN;
ALTER TABLE "ProductVariant" ADD COLUMN "labelRetiredAt" TIMESTAMP(3);

-- A deleted garment's physical tags can survive indefinitely. Reserve both
-- identifiers even after a product cascade, so old tags cannot match new stock.
CREATE TABLE "ReservedVariantCode" (
  sku TEXT PRIMARY KEY,
  "labelCode" TEXT NOT NULL UNIQUE
);
INSERT INTO "ReservedVariantCode" SELECT sku, "labelCode" FROM "ProductVariant";
CREATE FUNCTION reserve_variant_code() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO "ReservedVariantCode" VALUES (NEW.sku, NEW."labelCode");
  ELSIF OLD."labelRetiredAt" IS NOT NULL AND OLD."labelRetiredAt" IS DISTINCT FROM NEW."labelRetiredAt" THEN
    RAISE EXCEPTION 'Retired label cannot be reused';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER reserve_variant_code AFTER INSERT OR UPDATE OF "labelRetiredAt" ON "ProductVariant"
FOR EACH ROW EXECUTE FUNCTION reserve_variant_code();
COMMIT;
