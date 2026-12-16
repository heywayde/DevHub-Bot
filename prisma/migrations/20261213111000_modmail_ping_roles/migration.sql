ALTER TABLE "GuildConfig"
  ADD COLUMN "modmailPingRoleIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

UPDATE "GuildConfig"
SET "modmailPingRoleIds" = ARRAY["modmailPingRoleId"]
WHERE "modmailPingRoleId" IS NOT NULL;

ALTER TABLE "GuildConfig"
  DROP COLUMN "modmailPingRoleId";
