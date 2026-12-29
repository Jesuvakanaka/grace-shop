-- ZP-1673: a third design. Additive; no website changes. A value of an enum cannot be taken away: to undo, move websites off it
-- (UPDATE "Website" SET "design" = 'IMMERSIVE' WHERE "design" = 'CLASSIC') and leave the name unused.
ALTER TYPE "WebsiteDesign" ADD VALUE 'CLASSIC';
