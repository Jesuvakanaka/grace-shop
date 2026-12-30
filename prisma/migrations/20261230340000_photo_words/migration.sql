-- ZP-1666: what the owner said when they asked for a photo to be made again: a mistake to correct, or another look they want.
-- Additive; used only where one server runs several businesses. Undo: ALTER TABLE "CaptureDraft" DROP COLUMN "photoWords";
ALTER TABLE "CaptureDraft" ADD COLUMN "photoWords" JSONB;
