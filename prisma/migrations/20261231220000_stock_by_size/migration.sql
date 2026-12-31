-- ZP-981: how many the owner has of each size and colour of a product. Optional: a product without rows is counted
-- as one number, as before. When there are rows, the product's own quantity is their sum (kept by the program in the
-- same save, through the ordinary stock correction). Private: customers only learn which ones are finished.
CREATE TABLE "ProductVariant" (
    "id" SERIAL NOT NULL,
    "productId" INTEGER NOT NULL,
    "size" TEXT NOT NULL DEFAULT '',
    "colour" TEXT NOT NULL DEFAULT '',
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProductVariant_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ProductVariant_quantity_check" CHECK ("quantity" >= 0),
    CONSTRAINT "ProductVariant_named_check" CHECK ("size" <> '' OR "colour" <> '')
);
CREATE UNIQUE INDEX "ProductVariant_productId_size_colour_key" ON "ProductVariant"("productId", "size", "colour");
ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;
