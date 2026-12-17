BEGIN;
CREATE UNIQUE INDEX "ProductVariant_productId_id_key" ON "ProductVariant" ("productId",id);
ALTER TABLE "SaleItem" ADD COLUMN "variantId" INTEGER,
  ADD CONSTRAINT "SaleItem_productId_variantId_fkey" FOREIGN KEY ("productId","variantId")
  REFERENCES "ProductVariant" ("productId",id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockMovement" ADD COLUMN "variantId" INTEGER,
  ADD COLUMN "variantOpening" INTEGER, ADD COLUMN "variantClosing" INTEGER,
  ADD COLUMN "countReason" TEXT,
  ADD CONSTRAINT "StockMovement_productId_variantId_fkey" FOREIGN KEY ("productId","variantId")
  REFERENCES "ProductVariant" ("productId",id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CHECK ("countReason" IN ('STOCKTAKE','DAMAGE','LOSS','CORRECTION')),
  ADD CHECK ("variantId" IS NULL OR ("variantOpening" IS NOT NULL AND "variantClosing" IS NOT NULL
    AND "variantOpening" >= 0 AND "variantClosing" >= 0 AND "variantClosing" - "variantOpening" = quantity));
CREATE INDEX "StockMovement_variantId_idx" ON "StockMovement" ("variantId");
CREATE INDEX "SaleItem_variantId_idx" ON "SaleItem" ("variantId");

-- Existing opening balance writers
-- only know the product. Never infer an option on a split product.
CREATE FUNCTION resolve_stock_variant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."variantId" IS NULL THEN
    SELECT id INTO STRICT NEW."variantId" FROM "ProductVariant" WHERE "productId" = NEW."productId";
    NEW."variantOpening" := NEW."openingBalance";
    NEW."variantClosing" := NEW."closingBalance";
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER link_stock_variant BEFORE INSERT ON "StockMovement"
FOR EACH ROW EXECUTE FUNCTION resolve_stock_variant();
COMMIT;
