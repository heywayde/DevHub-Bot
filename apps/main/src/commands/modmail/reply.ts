import {
  ChannelType,
  MessageFlags,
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
import {
  announceTicketClaim,
  claimTicketIfUnclaimed,
} from "../../utils/modmail-claims.js";
import { queueStaffReplyAndDeliver } from "../../utils/modmail-relay.js";

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("reply")
    .setDescription("Reply to the user on this Modmail ticket.")
    .addStringOption((option) =>
      option
        .setName("message")
        .setDescription("The message to send to the user.")
        .setRequired(true)
        .setMaxLength(4000),
    )
    .addBooleanOption((option) =>
      option
        .setName("anonymous")
        .setDescription("Send as the DevHub Support Team.")
        .setRequired(false),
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
        content: "This channel is not an active Modmail ticket.",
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
        content: "You do not have permission to reply to Modmail tickets.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const text = interaction.options.getString("message", true);
    const anonymous = interaction.options.getBoolean("anonymous") ?? false;
    let claimWarning: string | undefined;
    try {
      const newlyClaimed = await claimTicketIfUnclaimed(
        ticket.id,
        interaction.user.id,
      );
      if (newlyClaimed) await announceTicketClaim(channel, interaction.user.id);
    } catch (error) {
      claimWarning = "The reply was delivered, but the ticket could not be claimed.";
      modmailLogger.error("Could not automatically claim the Modmail ticket.", {
        error,
        ticketId: ticket.id,
        claimedBy: interaction.user.id,
      });
    }

    const delivered = await queueStaffReplyAndDeliver(
      interaction.client,
      ticket,
      channel,
      {
        interactionId: interaction.id,
        senderId: interaction.user.id,
        senderTag: interaction.user.tag,
        content: text,
        createdAt: interaction.createdAt,
        anonymous,
      },
    );
    if (!delivered) {
      modmailLogger.warn("Staff reply could not be delivered because DMs are disabled.", {
        ticketId: ticket.id,
        userId: ticket.userId,
        repliedBy: interaction.user.id,
      });
      await interaction.reply({
        content: "The user has DMs disabled. Your reply is saved and will be retried after the bot restarts.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    let transcriptWarning: string | undefined;
    try {
      await channel.send({
        embeds: [
          createEmbed("neutral", {
            title: "Staff reply",
            description: text,
          }).setAuthor({
            name: `${interaction.user.tag} (${interaction.user.id})`,
          }),
        ],
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      transcriptWarning = "The DM was delivered, but the reply could not be recorded in the ticket.";
      modmailLogger.error("Delivered Modmail reply could not be recorded in the ticket.", {
        error,
        ticketId: ticket.id,
        userId: ticket.userId,
      });
    }

    modmailLogger.success("Delivered staff reply.", {
      ticketId: ticket.id,
      userId: ticket.userId,
      repliedBy: interaction.user.id,
      anonymous,
    });
    await interaction.reply({
      content: [
        `Your reply was sent to <@${ticket.userId}>.`,
        claimWarning,
        transcriptWarning,
      ]
        .filter((warning): warning is string => Boolean(warning))
        .join(" "),
      flags: MessageFlags.Ephemeral,
    });
  },
};
