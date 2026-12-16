CREATE TYPE "ModmailIntakeStatus" AS ENUM ('CATEGORY', 'ISSUE', 'CONFIRM', 'OPENING');

ALTER TABLE "ModmailTicket"
ADD COLUMN "categoryKey" TEXT,
ADD COLUMN "categoryLabel" TEXT,
ADD COLUMN "issueKey" TEXT,
ADD COLUMN "issueLabel" TEXT,
ADD COLUMN "supportRoleId" TEXT,
ADD COLUMN "claimedById" TEXT;

CREATE TABLE "ModmailCategoryConfig" (
    "guildId" TEXT NOT NULL,
    "categoryKey" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "supportRoleId" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModmailCategoryConfig_pkey" PRIMARY KEY ("guildId", "categoryKey")
);

CREATE TABLE "ModmailIntake" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "ModmailIntakeStatus" NOT NULL DEFAULT 'CATEGORY',
    "categoryKey" TEXT,
    "issueKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModmailIntake_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ModmailIntakeMessage" (
    "id" TEXT NOT NULL,
    "intakeId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "content" TEXT,
    "attachmentNames" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "attachmentUrls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "sourceCreatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deliveredAt" TIMESTAMP(3),

    CONSTRAINT "ModmailIntakeMessage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ModmailIntake_guildId_userId_key" ON "ModmailIntake"("guildId", "userId");
CREATE UNIQUE INDEX "ModmailIntakeMessage_messageId_key" ON "ModmailIntakeMessage"("messageId");
CREATE INDEX "ModmailIntakeMessage_intakeId_createdAt_idx" ON "ModmailIntakeMessage"("intakeId", "createdAt");

ALTER TABLE "ModmailCategoryConfig"
ADD CONSTRAINT "ModmailCategoryConfig_guildId_fkey"
FOREIGN KEY ("guildId") REFERENCES "GuildConfig"("guildId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ModmailIntake"
ADD CONSTRAINT "ModmailIntake_guildId_fkey"
FOREIGN KEY ("guildId") REFERENCES "GuildConfig"("guildId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ModmailIntakeMessage"
ADD CONSTRAINT "ModmailIntakeMessage_intakeId_fkey"
FOREIGN KEY ("intakeId") REFERENCES "ModmailIntake"("id") ON DELETE CASCADE ON UPDATE CASCADE;
