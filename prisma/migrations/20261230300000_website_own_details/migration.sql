-- ZP-1672: a website may have its own address, opening hours, story and so on. Empty: the business's own, as before. Additive.
-- Undo: ALTER TABLE "Website" DROP COLUMN "ownDetails";
ALTER TABLE "Website" ADD COLUMN "ownDetails" JSONB NOT NULL DEFAULT '{}';
