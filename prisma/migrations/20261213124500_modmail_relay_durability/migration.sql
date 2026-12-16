CREATE TYPE "ModmailRelayDirection" AS ENUM ('USER_TO_STAFF', 'STAFF_TO_USER');

ALTER TABLE "ModmailTicket"
ADD COLUMN "lastUserMessageId" TEXT,
ADD COLUMN "lastStaffMessageId" TEXT;

CREATE TABLE "ModmailRelayMessage" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "sourceMessageId" TEXT NOT NULL,
    "direction" "ModmailRelayDirection" NOT NULL,
    "senderId" TEXT NOT NULL,
    "senderTag" TEXT NOT NULL,
    "content" TEXT,
    "attachmentNames" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "attachmentUrls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "anonymous" BOOLEAN NOT NULL DEFAULT false,
    "sourceCreatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deliveredAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "destinationMessageId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ModmailRelayMessage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ModmailRelayMessage_sourceMessageId_key"
ON "ModmailRelayMessage"("sourceMessageId");

CREATE INDEX "ModmailRelayMessage_ticketId_deliveredAt_failedAt_sourceCreatedAt_idx"
ON "ModmailRelayMessage"("ticketId", "deliveredAt", "failedAt", "sourceCreatedAt");

ALTER TABLE "ModmailRelayMessage"
ADD CONSTRAINT "ModmailRelayMessage_ticketId_fkey"
FOREIGN KEY ("ticketId") REFERENCES "ModmailTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;
