-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "GuildConfig" (
    "guildId" TEXT NOT NULL,
    "marketplaceChannelId" TEXT,
    "modmailCategoryId" TEXT,
    "modmailLogChannelId" TEXT,
    "moderationLogChannelId" TEXT,
    "moderatorRoleId" TEXT,
    "verifiedRoleId" TEXT,
    "clientRoleId" TEXT,
    "developerRoleId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GuildConfig_pkey" PRIMARY KEY ("guildId")
);

-- CreateTable
CREATE TABLE "ModmailThread" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channelId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModmailThread_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ModmailThread_channelId_key" ON "ModmailThread"("channelId");

-- CreateIndex
CREATE INDEX "ModmailThread_guildId_status_idx" ON "ModmailThread"("guildId", "status");

-- CreateIndex
CREATE INDEX "ModmailThread_userId_status_idx" ON "ModmailThread"("userId", "status");

-- AddForeignKey
ALTER TABLE "ModmailThread" ADD CONSTRAINT "ModmailThread_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "GuildConfig"("guildId") ON DELETE CASCADE ON UPDATE CASCADE;
