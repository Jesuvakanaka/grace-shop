-- ZP-1331: what the owner says a product of this category must have before a website shows it
-- (src/lib/websites/category-checks.ts). Empty: only the checks every product has.
ALTER TABLE "Category" ADD COLUMN "mustHave" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
