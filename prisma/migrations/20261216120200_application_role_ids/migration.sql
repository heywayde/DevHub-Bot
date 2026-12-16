ALTER TABLE "TalentApplication"
ADD COLUMN "targetRoleId" TEXT NOT NULL DEFAULT '',
ADD COLUMN "previousRoleId" TEXT;

ALTER TABLE "TalentApplication"
ALTER COLUMN "targetRoleId" DROP DEFAULT;
