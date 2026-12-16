import {
  createEmbed,
  prisma,
} from "@devhub/shared";
import type { ModmailChannel } from "./modmail.js";

export async function claimTicketIfUnclaimed(
  ticketId: string,
  userId: string,
): Promise<boolean> {
  const result = await prisma.modmailTicket.updateMany({
    where: { id: ticketId, status: "OPEN", claimedById: null },
    data: { claimedById: userId },
  });
  if (result.count !== 1) return false;
  return true;
}

export async function announceTicketClaim(
  channel: ModmailChannel,
  userId: string,
): Promise<void> {
  await channel.send({
    embeds: [
      createEmbed("success", {
        title: "Ticket claimed",
        description: `Claimed by <@${userId}>.`,
      }),
    ],
    allowedMentions: { users: [userId], parse: [] },
  });
}

export async function announceClaimTransfer(
  channel: ModmailChannel,
  fromUserId: string,
  toUserId: string,
): Promise<void> {
  await channel.send({
    embeds: [
      createEmbed("primary", {
        title: "Ticket transferred",
        description: `<@${fromUserId}> transferred this ticket to <@${toUserId}>.`,
      }),
    ],
    allowedMentions: { users: [fromUserId, toUserId], parse: [] },
  });
}

export async function announceTicketUnclaimed(
  channel: ModmailChannel,
  previousClaimantId: string,
): Promise<void> {
  await channel.send({
    embeds: [
      createEmbed("neutral", {
        title: "Ticket unclaimed",
        description: `<@${previousClaimantId}> released this ticket.`,
      }),
    ],
    allowedMentions: { users: [previousClaimantId], parse: [] },
  });
}

