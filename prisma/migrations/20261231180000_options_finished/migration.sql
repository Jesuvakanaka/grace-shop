-- ZP-981: the sizes and colours of a product that are finished for now. The owner ticks them; customers see them
-- crossed out and cannot choose them. Written like "sizes" and "colours": the owner's own words, with commas.
-- Nothing here counts stock: the product keeps one quantity.
ALTER TABLE "Product" ADD COLUMN "sizesOut" TEXT, ADD COLUMN "coloursOut" TEXT;
