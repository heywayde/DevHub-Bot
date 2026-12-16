import {
  ChannelType,
  DiscordAPIError,
  MessageFlags,
  RESTJSONErrorCodes,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import {
  createEmbed,
  getModmailConfig,
  modmailLogger,
  prisma,
  requireEnv,
  type BotCommand,
} from "@devhub/shared";
import { hasModmailStaffAccess } from "../../utils/modmail-access.js";
import { buildTicketTranscript, fetchTicketMessages } from "../../utils/transcript.js";

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("close")
    .setDescription("Close this Modmail ticket and save its transcript.")
    .addStringOption((option) =>
      option
        .setName("reason")
        .setDescription("Optional reason for closing the ticket.")
        .setRequired(false)
        .setMaxLength(500),
    ),
  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!interaction.inGuild() || interaction.guildId !== requireEnv("SUPPORT_GUILD_ID")) {
      await interaction.editReply({
        content: "This command is only available in the support server.",
      });
      return;
    }
    if (
      interaction.channel?.type !== ChannelType.GuildText &&
      interaction.channel?.type !== ChannelType.PublicThread
    ) {
      await interaction.editReply({
        content: "Run this command inside a Modmail ticket thread.",
      });
      return;
    }

    const channel = interaction.channel;
    const ticket = await prisma.modmailTicket.findFirst({
      where: {
        guildId: interaction.guildId,
        channelId: channel.id,
        status: "OPEN",
      },
    });
    if (!ticket) {
      await interaction.editReply({
        content: "This channel is not an active Modmail ticket.",
      });
      return;
    }

    const modmailConfig = await getModmailConfig(interaction.guildId);
    if (
      !hasModmailStaffAccess(
        interaction,
        modmailConfig.moderatorRoleId,
        ticket.supportRoleId,
      )
    ) {
      await interaction.editReply({
        content: "You do not have permission to close Modmail tickets.",
      });
      return;
    }
    if (!modmailConfig.logChannelId) {
      await interaction.editReply({
        content: "The Modmail transcript log channel is not configured.",
      });
      return;
    }

    const reason = interaction.options.getString("reason")?.trim() || undefined;
    const closedAt = new Date();
    const messages = await fetchTicketMessages(channel);
    const transcript = buildTicketTranscript(messages, {
      id: ticket.id,
      guildId: ticket.guildId,
      userId: ticket.userId,
      createdAt: ticket.createdAt,
      closedAt,
      reason,
    });

    const guild = await interaction.client.guilds.fetch(interaction.guildId);
    const logChannel = await guild.channels.fetch(modmailConfig.logChannelId);
    if (!logChannel?.isTextBased() || logChannel.isDMBased()) {
      throw new Error(
        `Configured Modmail log channel ${modmailConfig.logChannelId} is not a text channel.`,
      );
    }
    await logChannel.send({
      embeds: [
        createEmbed("neutral", {
          title: "Modmail ticket closed",
          fields: [
            { name: "User", value: `<@${ticket.userId}> (${ticket.userId})`, inline: true },
            { name: "Closed by", value: `${interaction.user.tag} (${interaction.user.id})`, inline: true },
            { name: "Reason", value: reason || "No reason provided" },
          ],
        }),
      ],
      files: [
        { attachment: transcript.markdown, name: `modmail-${ticket.id}.md` },
        { attachment: transcript.html, name: `modmail-${ticket.id}.html` },
      ],
    });

    let notificationWarning: string | undefined;
    try {
      const user = await interaction.client.users.fetch(ticket.userId);
      await user.send({
        embeds: [
          createEmbed("success", {
            title: "Modmail ticket closed",
            description: reason
              ? `Your support conversation has been closed.\n\nReason: ${reason}`
              : "Your support conversation has been closed.",
          }),
        ],
      });
    } catch (error) {
      if (
        error instanceof DiscordAPIError &&
        error.code === RESTJSONErrorCodes.CannotSendMessagesToThisUser
      ) {
        notificationWarning = "The user's DMs are disabled; they could not be notified.";
        modmailLogger.warn("Could not DM the user because DMs are disabled.", {
          ticketId: ticket.id,
          userId: ticket.userId,
        });
      } else {
        notificationWarning = "The user could not be notified due to a Discord error.";
        modmailLogger.error("Could not notify the user that their Modmail ticket was closed.", {
          error,
          ticketId: ticket.id,
          userId: ticket.userId,
        });
      }
    }

    await prisma.modmailTicket.update({
      where: { id: ticket.id },
      data: { status: "CLOSED", closedAt, openKey: null },
    });

    let channelDeletionWarning: string | undefined;
    try {
      if (channel.type === ChannelType.PublicThread) {
        await channel.setLocked(true, `Modmail ticket closed by ${interaction.user.tag}`);
        await channel.setArchived(true, `Modmail ticket closed by ${interaction.user.tag}`);
      } else {
        await channel.delete(`Modmail ticket closed by ${interaction.user.tag}`);
      }
    } catch (error) {
      channelDeletionWarning =
        channel.type === ChannelType.PublicThread
          ? "The ticket was closed, but its thread could not be archived."
          : "The ticket was closed, but its channel could not be deleted.";
      modmailLogger.error("Closed Modmail ticket channel could not be finalized.", {
        error,
        ticketId: ticket.id,
        channelId: channel.id,
      });
    }

    modmailLogger.success("Closed Modmail ticket and saved transcript.", {
      ticketId: ticket.id,
      channelId: channel.id,
      userId: ticket.userId,
      closedBy: interaction.user.id,
      notificationWarning,
      channelDeletionWarning,
    });

    const warnings = [notificationWarning, channelDeletionWarning].filter(
      (warning): warning is string => Boolean(warning),
    );
    await interaction.editReply({
      content: warnings.length
        ? `Ticket closed and transcript saved. ${warnings.join(" ")}`
        : "Ticket closed and transcript saved.",
    });
  },
};
