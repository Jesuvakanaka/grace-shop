-- ZP-1557: Vyra may look at a shop only while its owner allows it, and everything about it is written down. Additive; used only
-- where one server runs several businesses. Undo: DROP TABLE "SupportChange", "SupportVisit", "SupportAccess";
-- DROP FUNCTION support_is_final(); DROP FUNCTION support_access_only_ends();
CREATE TABLE "SupportAccess" (
    "id" SERIAL NOT NULL,
    "mayChange" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT NOT NULL,
    "openedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "endedBy" TEXT,
    CONSTRAINT "SupportAccess_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SupportAccess_ended_check" CHECK (("endedAt" IS NULL) = ("endedBy" IS NULL)),
    CONSTRAINT "SupportAccess_short_check" CHECK ("endsAt" <= "createdAt" + interval '73 hours')
);
CREATE UNIQUE INDEX "SupportAccess_one_open" ON "SupportAccess" ((true)) WHERE "endedAt" IS NULL;

CREATE TABLE "SupportVisit" (
    "id" SERIAL NOT NULL,
    "accessId" INTEGER NOT NULL,
    "staff" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "codeStep" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SupportVisit_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SupportVisit_accessId_fkey" FOREIGN KEY ("accessId") REFERENCES "SupportAccess"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SupportVisit_staff_codeStep_key" ON "SupportVisit"("staff", "codeStep");

CREATE TABLE "SupportChange" (
    "id" SERIAL NOT NULL,
    "visitId" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SupportChange_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SupportChange_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "SupportVisit"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "SupportChange_visitId_idx" ON "SupportChange"("visitId");

CREATE FUNCTION support_is_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'What Vyra did in a shop is never edited or removed'; END $$;
CREATE TRIGGER "SupportVisit_final" BEFORE UPDATE OR DELETE ON "SupportVisit" FOR EACH ROW EXECUTE FUNCTION support_is_final();
CREATE TRIGGER "SupportChange_final" BEFORE UPDATE OR DELETE ON "SupportChange" FOR EACH ROW EXECUTE FUNCTION support_is_final();
CREATE TRIGGER "SupportAccess_kept" BEFORE DELETE ON "SupportAccess" FOR EACH ROW EXECUTE FUNCTION support_is_final();
-- Permission can be ended once, and nothing else about it can change: no longer time, no more rights.
CREATE FUNCTION support_access_only_ends() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."endedAt" IS NOT NULL OR (NEW."id", NEW."mayChange", NEW."reason", NEW."openedBy", NEW."createdAt", NEW."endsAt") IS DISTINCT FROM (OLD."id", OLD."mayChange", OLD."reason", OLD."openedBy", OLD."createdAt", OLD."endsAt") THEN
    RAISE EXCEPTION 'Permission for Vyra can only be ended';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "SupportAccess_only_ends" BEFORE UPDATE ON "SupportAccess" FOR EACH ROW EXECUTE FUNCTION support_access_only_ends();
