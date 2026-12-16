CREATE TYPE "MarketplaceCategory" AS ENUM ('HIRING', 'FOR_HIRE', 'ASSET');
CREATE TYPE "MarketplacePostStatus" AS ENUM ('OPEN', 'FILLED', 'CLOSED');
CREATE TYPE "ScamRecordStatus" AS ENUM ('PENDING', 'VERIFIED', 'DISMISSED');

ALTER TABLE "GuildConfig"
ADD COLUMN "marketplaceHiringChannelId" TEXT,
ADD COLUMN "marketplaceForHireChannelId" TEXT,
ADD COLUMN "marketplaceAssetChannelId" TEXT,
ADD COLUMN "scamReviewChannelId" TEXT;

CREATE TABLE "MarketplacePost" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "messageId" TEXT,
    "category" "MarketplaceCategory" NOT NULL,
    "title" TEXT NOT NULL,
    "budget" TEXT NOT NULL,
    "paymentTerms" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "MarketplacePostStatus" NOT NULL DEFAULT 'OPEN',
    "lastBumpedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketplacePost_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ScamRecord" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "targetUserId" TEXT NOT NULL,
    "reporterId" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "evidenceUrl" TEXT NOT NULL,
    "status" "ScamRecordStatus" NOT NULL DEFAULT 'PENDING',
    "sourceListingId" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewChannelId" TEXT,
    "reviewMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScamRecord_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Vouch" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Vouch_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MarketplacePost_messageId_key"
ON "MarketplacePost"("messageId");
CREATE INDEX "MarketplacePost_guildId_category_status_idx"
ON "MarketplacePost"("guildId", "category", "status");
CREATE INDEX "MarketplacePost_authorId_status_idx"
ON "MarketplacePost"("authorId", "status");
CREATE INDEX "ScamRecord_guildId_targetUserId_status_createdAt_idx"
ON "ScamRecord"("guildId", "targetUserId", "status", "createdAt");
CREATE INDEX "ScamRecord_guildId_status_createdAt_idx"
ON "ScamRecord"("guildId", "status", "createdAt");
CREATE UNIQUE INDEX "Vouch_guildId_targetId_reviewerId_key"
ON "Vouch"("guildId", "targetId", "reviewerId");
CREATE INDEX "Vouch_guildId_reviewerId_createdAt_idx"
ON "Vouch"("guildId", "reviewerId", "createdAt");
CREATE INDEX "Vouch_guildId_targetId_createdAt_idx"
ON "Vouch"("guildId", "targetId", "createdAt");

ALTER TABLE "MarketplacePost"
ADD CONSTRAINT "MarketplacePost_guildId_fkey"
FOREIGN KEY ("guildId") REFERENCES "GuildConfig"("guildId")
ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ScamRecord"
ADD CONSTRAINT "ScamRecord_guildId_fkey"
FOREIGN KEY ("guildId") REFERENCES "GuildConfig"("guildId")
ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Vouch"
ADD CONSTRAINT "Vouch_guildId_fkey"
FOREIGN KEY ("guildId") REFERENCES "GuildConfig"("guildId")
ON DELETE CASCADE ON UPDATE CASCADE;
