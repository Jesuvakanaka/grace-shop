-- ZP-1674: what an "Add with AI" draft is. Additive; every draft there is stays clothing.
CREATE TYPE "CaptureSubject" AS ENUM ('CLOTHING', 'PRODUCT');
ALTER TABLE "CaptureDraft" ADD COLUMN "subject" "CaptureSubject" NOT NULL DEFAULT 'CLOTHING';
