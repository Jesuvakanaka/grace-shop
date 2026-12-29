-- ZP-1673: the design of each website. Additive. A website that sells other products than fashion starts on the design made for it.
-- Undo: ALTER TABLE "Website" DROP COLUMN "design"; DROP TYPE "WebsiteDesign";
CREATE TYPE "WebsiteDesign" AS ENUM ('IMMERSIVE', 'TECHNOLOGY');
ALTER TABLE "Website" ADD COLUMN "design" "WebsiteDesign" NOT NULL DEFAULT 'IMMERSIVE';
UPDATE "Website" SET "design" = 'TECHNOLOGY' WHERE "sells" = 'OTHER';
