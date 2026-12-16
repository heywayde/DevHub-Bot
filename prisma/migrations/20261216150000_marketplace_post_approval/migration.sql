ALTER TYPE "MarketplacePostStatus" ADD VALUE 'REJECTED';

ALTER TABLE "MarketplacePost"
ADD COLUMN "reviewChannelId" TEXT,
ADD COLUMN "reviewMessageId" TEXT,
ADD COLUMN "reviewedById" TEXT,
ADD COLUMN "reviewedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "MarketplacePost_reviewMessageId_key"
ON "MarketplacePost"("reviewMessageId");
