CREATE TYPE "ModmailTicketStatus" AS ENUM ('OPEN', 'CLOSED');

ALTER TABLE "ModmailThread" RENAME TO "ModmailTicket";
ALTER TABLE "ModmailTicket"
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "ModmailTicketStatus"
    USING upper("status")::"ModmailTicketStatus";
ALTER TABLE "ModmailTicket"
  ALTER COLUMN "status" SET DEFAULT 'OPEN',
  ADD COLUMN "openKey" TEXT;

WITH ranked_open_tickets AS (
  SELECT
    "id",
    row_number() OVER (
      PARTITION BY "guildId", "userId"
      ORDER BY "createdAt" DESC, "id"
    ) AS ticket_rank
  FROM "ModmailTicket"
  WHERE "status" = 'OPEN'
)
UPDATE "ModmailTicket" AS ticket
SET
  "status" = 'CLOSED',
  "closedAt" = COALESCE(ticket."closedAt", CURRENT_TIMESTAMP)
FROM ranked_open_tickets
WHERE ticket."id" = ranked_open_tickets."id"
  AND ranked_open_tickets.ticket_rank > 1;

UPDATE "ModmailTicket"
SET "openKey" = "guildId" || ':' || "userId"
WHERE "status" = 'OPEN';

ALTER INDEX "ModmailThread_channelId_key"
  RENAME TO "ModmailTicket_channelId_key";
ALTER INDEX "ModmailThread_guildId_status_idx"
  RENAME TO "ModmailTicket_guildId_status_idx";
ALTER INDEX "ModmailThread_userId_status_idx"
  RENAME TO "ModmailTicket_userId_status_idx";
ALTER TABLE "ModmailTicket"
  RENAME CONSTRAINT "ModmailThread_guildId_fkey"
  TO "ModmailTicket_guildId_fkey";
CREATE UNIQUE INDEX "ModmailTicket_openKey_key"
  ON "ModmailTicket"("openKey");

CREATE TABLE "ModmailBlock" (
  "id" TEXT NOT NULL,
  "guildId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "reason" TEXT,
  "blockedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ModmailBlock_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ModmailBlock_guildId_userId_key"
  ON "ModmailBlock"("guildId", "userId");

ALTER TABLE "ModmailBlock"
  ADD CONSTRAINT "ModmailBlock_guildId_fkey"
  FOREIGN KEY ("guildId") REFERENCES "GuildConfig"("guildId")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ModCase" (
  "id" TEXT NOT NULL,
  "guildId" TEXT NOT NULL,
  "targetUserId" TEXT NOT NULL,
  "moderatorId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ModCase_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ModCase_guildId_targetUserId_idx"
  ON "ModCase"("guildId", "targetUserId");

ALTER TABLE "ModCase"
  ADD CONSTRAINT "ModCase_guildId_fkey"
  FOREIGN KEY ("guildId") REFERENCES "GuildConfig"("guildId")
  ON DELETE CASCADE ON UPDATE CASCADE;
