-- ZP-991: which of a business's websites a visit was on, because each website has its own allowance. Null on a single shop.
-- Additive; no value is filled in for older rows. Undo: ALTER TABLE "AnalyticsEvent" DROP COLUMN "websiteId";
ALTER TABLE "AnalyticsEvent" ADD COLUMN "websiteId" VARCHAR(64);
