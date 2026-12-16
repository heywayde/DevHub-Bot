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
import { hasModmailStaffMemberAccess } from "../../utils/modmail.js";
import { announceClaimTransfer } from "../../utils/modmail-claims.js";

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("transfer")
    .setDescription("Transfer this claimed Modmail ticket to another support member.")
    .addUserOption((option) =>
      option
        .setName("member")
        .setDescription("The support member who will take ownership.")
        .setRequired(true),
    ),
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
        content: "You do not have permission to transfer this ticket.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (!ticket.claimedById) {
      await interaction.reply({
        content: "Claim this ticket before transferring it.",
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
        content: "Only the claimant or a server moderator can transfer this ticket.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const targetUser = interaction.options.getUser("member", true);
    const guild = await interaction.client.guilds.fetch(interaction.guildId);
    const targetMember = await guild.members.fetch(targetUser.id);
    if (
      targetMember.user.bot ||
      !hasModmailStaffMemberAccess(
        targetMember,
        ticket.supportRoleId,
        config.moderatorRoleId,
      )
    ) {
      await interaction.reply({
        content: "The transfer target must be a member of this ticket's support team.",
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
      data: { claimedById: targetMember.id },
    });
    if (result.count !== 1) {
      await interaction.reply({
        content: "The ticket claim changed before it could be transferred. Please try again.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await announceClaimTransfer(channel, ticket.claimedById, targetMember.id);
    modmailLogger.success("Transferred Modmail ticket.", {
      ticketId: ticket.id,
      previousClaimant: ticket.claimedById,
      newClaimant: targetMember.id,
      transferredBy: interaction.user.id,
    });
    await interaction.reply({
      content: `Ticket ownership transferred to <@${targetMember.id}>.`,
      flags: MessageFlags.Ephemeral,
    });
  },
};
