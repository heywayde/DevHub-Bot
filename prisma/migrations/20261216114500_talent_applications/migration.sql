CREATE TYPE "TalentApplicationStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "TalentApplication" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "applicantId" TEXT NOT NULL,
    "activeKey" TEXT,
    "trackKey" TEXT NOT NULL,
    "trackLabel" TEXT NOT NULL,
    "tier" INTEGER NOT NULL,
    "targetRoleName" TEXT NOT NULL,
    "previousRoleName" TEXT,
    "experience" TEXT,
    "sampleUrls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "sampleNames" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "status" "TalentApplicationStatus" NOT NULL DEFAULT 'DRAFT',
    "reviewerId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewChannelId" TEXT,
    "reviewMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TalentApplication_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TalentApplication_activeKey_key"
ON "TalentApplication"("activeKey");
CREATE INDEX "TalentApplication_guildId_applicantId_status_idx"
ON "TalentApplication"("guildId", "applicantId", "status");
CREATE INDEX "TalentApplication_guildId_status_createdAt_idx"
ON "TalentApplication"("guildId", "status", "createdAt");

ALTER TABLE "TalentApplication"
ADD CONSTRAINT "TalentApplication_guildId_fkey"
FOREIGN KEY ("guildId") REFERENCES "GuildConfig"("guildId")
ON DELETE CASCADE ON UPDATE CASCADE;
