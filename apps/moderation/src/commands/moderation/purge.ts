import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type Channel,
} from "discord.js";
import type { BotCommand } from "@devhub/shared";
import {
  replyEphemeral,
  requireModerationStaff,
} from "../../utils/moderation.js";

type PurgeableChannel = Extract<
  Channel,
  {
    type:
      | ChannelType.GuildText
      | ChannelType.GuildAnnouncement
      | ChannelType.PublicThread
      | ChannelType.PrivateThread;
  }
>;

function isPurgeableChannel(channel: Channel): channel is PurgeableChannel {
  switch (channel.type) {
    case ChannelType.GuildText:
    case ChannelType.GuildAnnouncement:
    case ChannelType.PublicThread:
    case ChannelType.PrivateThread:
      return true;
    default:
      return false;
  }
}

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("purge")
    .setDescription("Bulk-delete recent messages in this channel.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption((option) =>
      option
        .setName("amount")
        .setDescription("Number of messages to delete (1-100).")
        .setRequired(true)
        .setMinValue(1)
        .setMaxValue(100),
    )
    .addUserOption((option) =>
      option.setName("user").setDescription("Only delete messages by this user."),
    ),
  async execute(interaction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!(await requireModerationStaff(interaction))) return;
    const channel = interaction.channel;
    if (!channel || !isPurgeableChannel(channel)) {
      await replyEphemeral(interaction, "Purge can only be used in a text channel or thread.");
      return;
    }
    const botMember =
      interaction.guild!.members.me ?? (await interaction.guild!.members.fetchMe());
    if (
      !channel
        .permissionsFor(botMember)
        ?.has(PermissionFlagsBits.ManageMessages)
    ) {
      await replyEphemeral(interaction, "The bot needs Manage Messages in this channel to purge messages.");
      return;
    }
    const amount = interaction.options.getInteger("amount", true);
    if (amount < 1 || amount > 100) {
      await replyEphemeral(interaction, "Amount must be between 1 and 100.");
      return;
    }
    const user = interaction.options.getUser("user");
    const recentMessages = await channel.messages.fetch({ limit: 100 });
    const messages = recentMessages
      .filter((message) => !user || message.author.id === user.id)
      .first(amount);
    if (messages.length === 0) {
      await replyEphemeral(interaction, "No matching recent messages were found.");
      return;
    }

    const deleted = await channel.bulkDelete(messages, true);
    await replyEphemeral(
      interaction,
      `Deleted ${deleted.size} recent message${deleted.size === 1 ? "" : "s"}${user ? ` from **${user.tag}**` : ""}.`,
    );
  },
};
