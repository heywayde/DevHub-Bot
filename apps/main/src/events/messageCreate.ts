import { ChannelType, Events, type Message } from "discord.js";
import {
  createEmbed,
  getModmailConfig,
  modmailLogger,
  prisma,
  requireEnv,
  type BotEventModule,
  type DevHubClient,
} from "@devhub/shared";
import { hasModmailStaffMemberAccess } from "../utils/modmail.js";
import {
  announceTicketClaim,
  claimTicketIfUnclaimed,
} from "../utils/modmail-claims.js";
import { handleIncomingModmailDm } from "../utils/modmail-intake.js";
import { queueStaffMessageAndDeliver } from "../utils/modmail-relay.js";

async function handleStaffTicketMessage(
  client: DevHubClient,
  message: Message,
): Promise<void> {
  if (
    message.author.bot ||
    message.webhookId ||
    message.guildId !== requireEnv("SUPPORT_GUILD_ID") ||
    (message.channel.type !== ChannelType.PublicThread &&
      message.channel.type !== ChannelType.GuildText)
  ) {
    return;
  }

  const ticket = await prisma.modmailTicket.findFirst({
    where: {
      guildId: message.guildId,
      channelId: message.channelId,
      status: "OPEN",
    },
  });
  if (!ticket) return;

  if (!message.guild) return;
  const member =
    message.member ?? (await message.guild.members.fetch(message.author.id));
  const config = await getModmailConfig(message.guildId);
  if (
    !hasModmailStaffMemberAccess(
      member,
      ticket.supportRoleId,
      config.moderatorRoleId,
    )
  ) {
    await message.reply({
      embeds: [
        createEmbed("warning", {
          title: "Not authorized",
          description: "Only this ticket's support team can reply here.",
        }),
      ],
      allowedMentions: { parse: [] },
    });
    return;
  }

  if (
    !message.content.trim() &&
    message.attachments.size === 0 &&
    message.embeds.length === 0 &&
    message.stickers.size === 0
  ) {
    return;
  }
  try {
    const newlyClaimed = await claimTicketIfUnclaimed(ticket.id, message.author.id);
    if (newlyClaimed) {
      try {
        await announceTicketClaim(message.channel, message.author.id);
      } catch (error) {
        modmailLogger.error("Could not announce the automatic Modmail claim.", {
          error,
          ticketId: ticket.id,
          claimedBy: message.author.id,
        });
      }
      modmailLogger.success("Claimed Modmail ticket on first staff response.", {
        ticketId: ticket.id,
        claimedBy: message.author.id,
      });
    }
  } catch (error) {
    modmailLogger.error("Could not automatically claim the Modmail ticket.", {
      error,
      ticketId: ticket.id,
      claimedBy: message.author.id,
    });
  }

  const delivered = await queueStaffMessageAndDeliver(
    client,
    ticket,
    message,
    message.channel,
  );
  if (delivered) {
    modmailLogger.success("Forwarded staff thread message to user.", {
      ticketId: ticket.id,
      userId: ticket.userId,
      repliedBy: message.author.id,
      messageId: message.id,
    });
  } else {
    modmailLogger.warn("Staff thread message was not delivered to the user.", {
      ticketId: ticket.id,
      userId: ticket.userId,
      repliedBy: message.author.id,
      messageId: message.id,
    });
  }
}

export const event: BotEventModule = {
  register(client): void {
    client.on(Events.MessageCreate, async (message) => {
      if (message.channel.isDMBased()) {
        try {
          await handleIncomingModmailDm(client, message);
        } catch (error) {
          modmailLogger.error("Failed to process incoming Modmail DM.", {
            error,
            userId: message.author.id,
            messageId: message.id,
          });
          try {
            await message.author.send({
              embeds: [
                createEmbed("danger", {
                  title: "Modmail temporarily unavailable",
                  description: "Your message could not be forwarded. Please try again later.",
                }),
              ],
            });
          } catch (notificationError) {
            modmailLogger.error("Could not notify the user that Modmail failed.", {
              error: notificationError,
              userId: message.author.id,
            });
          }
        }
        return;
      }

      if (message.channel.type === ChannelType.PublicThread) {
        try {
          await handleStaffTicketMessage(client, message);
        } catch (error) {
          modmailLogger.error("Failed to forward staff thread message.", {
            error,
            channelId: message.channelId,
            messageId: message.id,
          });
          try {
            await message.channel.send({
              embeds: [
                createEmbed("danger", {
                  title: "Message could not be delivered",
                  description: "The user's DM could not be sent. Please retry with `/reply`.",
                }),
              ],
              allowedMentions: { parse: [] },
            });
          } catch (notificationError) {
            modmailLogger.error("Could not display the thread relay failure.", {
              error: notificationError,
              channelId: message.channelId,
              messageId: message.id,
            });
          }
        }
      } else if (
        message.channel.type === ChannelType.GuildText &&
        message.guildId === requireEnv("SUPPORT_GUILD_ID")
      ) {
        try {
          const modmailConfig = await getModmailConfig(message.guildId);
          if (message.channel.parentId === modmailConfig.categoryId) {
            await handleStaffTicketMessage(client, message);
          }
        } catch (error) {
          modmailLogger.error("Failed to forward staff message from a legacy ticket.", {
            error,
            channelId: message.channelId,
            messageId: message.id,
          });
        }
      }
    });
  },
};
