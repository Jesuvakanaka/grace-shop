-- ZP-1647: a second step at sign-in, for each person who turns it on. Additive. Undo (everybody signs in with the password only):
-- ALTER TABLE "User" DROP COLUMN "codeSecret", DROP COLUMN "codeFrom", DROP COLUMN "codeLast", DROP COLUMN "spareCodes"; (the words in the enum may stay)
ALTER TYPE "TeamChangeKind" ADD VALUE 'CODE_ON';
ALTER TYPE "TeamChangeKind" ADD VALUE 'CODE_OFF';
ALTER TABLE "User" ADD COLUMN "codeSecret" TEXT, ADD COLUMN "codeFrom" TIMESTAMP(3), ADD COLUMN "codeLast" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "spareCodes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD CONSTRAINT "User_code_check" CHECK ("codeFrom" IS NULL OR "codeSecret" IS NOT NULL);
