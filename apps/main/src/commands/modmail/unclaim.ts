import {
  ChannelType,
  MessageFlags,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import {
  getModmailConfig,
  modmailLogger,
  prisma,
  requireEnv,
  type BotCommand,
} from "@devhub/shared";
import {
  hasModmailClaimManagementAccess,
  hasModmailStaffAccess,
} from "../../utils/modmail-access.js";
import { announceTicketUnclaimed } from "../../utils/modmail-claims.js";

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("unclaim")
    .setDescription("Release your claim on this Modmail ticket."),
  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.inGuild() || interaction.guildId !== requireEnv("SUPPORT_GUILD_ID")) {
      await interaction.reply({
        content: "This command is only available in the support server.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const channel = interaction.channel;
    if (
      !channel ||
      (channel.type !== ChannelType.PublicThread &&
        channel.type !== ChannelType.GuildText)
    ) {
      await interaction.reply({
        content: "Run this command inside an active Modmail ticket.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const ticket = await prisma.modmailTicket.findFirst({
      where: {
        guildId: interaction.guildId,
        channelId: channel.id,
        status: "OPEN",
      },
    });
    if (!ticket) {
      await interaction.reply({
        content: "This channel is not an active Modmail ticket.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const config = await getModmailConfig(interaction.guildId);
    if (!hasModmailStaffAccess(interaction, config.moderatorRoleId, ticket.supportRoleId)) {
      await interaction.reply({
        content: "You do not have permission to change this ticket's claim.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (!ticket.claimedById) {
      await interaction.reply({
        content: "This ticket is not currently claimed.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (
      !hasModmailClaimManagementAccess(
        interaction,
        ticket.claimedById,
        config.moderatorRoleId,
      )
    ) {
      await interaction.reply({
        content: "Only the claimant or a server moderator can unclaim this ticket.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const result = await prisma.modmailTicket.updateMany({
      where: {
        id: ticket.id,
        status: "OPEN",
        claimedById: ticket.claimedById,
      },
      data: { claimedById: null },
    });
    if (result.count !== 1) {
      await interaction.reply({
        content: "The ticket claim changed before it could be released. Please try again.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await announceTicketUnclaimed(channel, ticket.claimedById);
    modmailLogger.success("Unclaimed Modmail ticket.", {
      ticketId: ticket.id,
      previousClaimant: ticket.claimedById,
      unclaimedBy: interaction.user.id,
    });
    await interaction.reply({
      content: "The ticket is now unclaimed.",
      flags: MessageFlags.Ephemeral,
    });
  },
};
