-- ZP-975: each website's own main colour and background. Additive; existing websites keep the green and cream they have.
-- Undo: ALTER TABLE "Website" DROP COLUMN "mainColour", DROP COLUMN "background"; DROP TYPE "WebsiteBackground";
CREATE TYPE "WebsiteBackground" AS ENUM ('CREAM', 'WHITE', 'TINT');
ALTER TABLE "Website" ADD COLUMN "mainColour" TEXT NOT NULL DEFAULT '#5f7a1f', ADD COLUMN "background" "WebsiteBackground" NOT NULL DEFAULT 'CREAM';
-- The app puts this value in the page's style sheet, so the database holds the rule too.
ALTER TABLE "Website" ADD CONSTRAINT "Website_mainColour_check" CHECK ("mainColour" ~ '^#[0-9a-f]{6}$');
