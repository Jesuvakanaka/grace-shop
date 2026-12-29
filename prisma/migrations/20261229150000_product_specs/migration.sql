-- ZP-1673: brand, model, memory, storage, condition, warranty and what is in the box, as the owner confirmed them.
-- Additive and empty for every existing product. Undo: ALTER TABLE "Product" DROP COLUMN "specs";
ALTER TABLE "Product" ADD COLUMN "specs" JSONB;
ALTER TABLE "Product" ADD CONSTRAINT "Product_specs_check" CHECK ("specs" IS NULL OR jsonb_typeof("specs") = 'object');
