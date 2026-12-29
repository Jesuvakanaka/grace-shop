-- ZP-1552: an owner invites and removes people. Additive; used only where one server runs several businesses. Undo:
-- DROP TABLE "TeamChange", "TeamInvite"; DROP TYPE "TeamChangeKind"; DROP FUNCTION team_change_is_final();
-- ALTER TABLE "User" DROP COLUMN "phone", DROP COLUMN "sessionsFrom";
ALTER TABLE "User" ADD COLUMN "phone" TEXT, ADD COLUMN "sessionsFrom" TIMESTAMP(3);

CREATE TABLE "TeamInvite" (
    "id" SERIAL NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" INTEGER,
    "fullName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "wrongTries" INTEGER NOT NULL DEFAULT 0,
    "usedAt" TIMESTAMP(3),
    "withdrawnAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TeamInvite_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TeamInvite_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "TeamInvite_tokenHash_key" ON "TeamInvite"("tokenHash");

CREATE TYPE "TeamChangeKind" AS ENUM ('INVITED', 'JOINED', 'WITHDRAWN', 'ROLE', 'REMOVED', 'RETURNED', 'NEW_LINK', 'NEW_PASSWORD');
CREATE TABLE "TeamChange" (
    "id" SERIAL NOT NULL,
    "kind" "TeamChangeKind" NOT NULL,
    "userId" INTEGER,
    "person" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TeamChange_pkey" PRIMARY KEY ("id")
);
CREATE FUNCTION team_change_is_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Changes of the team are never edited or removed'; END $$;
CREATE TRIGGER "TeamChange_final" BEFORE UPDATE OR DELETE ON "TeamChange" FOR EACH ROW EXECUTE FUNCTION team_change_is_final();
