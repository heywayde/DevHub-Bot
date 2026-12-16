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
import { hasModmailStaffAccess } from "../../utils/modmail-access.js";
import {
  announceTicketClaim,
  claimTicketIfUnclaimed,
} from "../../utils/modmail-claims.js";

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("claim")
    .setDescription("Claim this Modmail ticket for yourself."),
  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.inGuild() || interaction.guildId !== requireEnv("SUPPORT_GUILD_ID")) {
      await interaction.reply({
        content: "This command is only available in the support server.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const channel = interaction.channel;
    if (!channel || channel.type !== ChannelType.PublicThread) {
      await interaction.reply({
        content: "Run this command inside an active Modmail ticket thread.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const ticket = await prisma.modmailTicket.findFirst({
      where: {
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        status: "OPEN",
      },
    });
    if (!ticket) {
      await interaction.reply({
        content: "This thread is not an active Modmail ticket.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const config = await getModmailConfig(interaction.guildId);
    if (
      !hasModmailStaffAccess(
        interaction,
        config?.moderatorRoleId,
        ticket.supportRoleId,
      )
    ) {
      await interaction.reply({
        content: "You do not have permission to claim this Modmail ticket.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const claimed = await claimTicketIfUnclaimed(
      ticket.id,
      interaction.user.id,
    );
    if (!claimed) {
      const current = await prisma.modmailTicket.findUnique({
        where: { id: ticket.id },
        select: { claimedById: true },
      });
      await interaction.reply({
        content: current?.claimedById
          ? current.claimedById === interaction.user.id
            ? "You have already claimed this ticket."
            : `This ticket is already claimed by <@${current.claimedById}>.`
          : "This ticket is no longer available to claim.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await announceTicketClaim(channel, interaction.user.id);
    modmailLogger.success("Claimed Modmail ticket.", {
      ticketId: ticket.id,
      claimedBy: interaction.user.id,
    });
    await interaction.reply({
      content: "You claimed this Modmail ticket.",
      flags: MessageFlags.Ephemeral,
    });
  },
};
