import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import {
  getGuildConfig,
  logger,
  prisma,
  type BotCommand,
} from "@devhub/shared";
import type { Client } from "discord.js";
import { formatCaseEmbed } from "../../utils/caseManager.js";
import {
  replyEphemeral,
  requireModerationStaff,
} from "../../utils/moderation.js";

async function getDisplayTag(client: Client, userId: string): Promise<string> {
  try {
    const user = await client.users.fetch(userId);
    return user.tag;
  } catch (error) {
    logger.warn("Could not resolve a moderation case user tag.", { error, userId });
    return userId;
  }
}

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("case")
    .setDescription("Display a moderation case.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addStringOption((option) =>
      option
        .setName("case_id")
        .setDescription("ID of the moderation case.")
        .setRequired(true)
        .setMaxLength(30),
    ),
  async execute(interaction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!(await requireModerationStaff(interaction))) return;
    const modCase = await prisma.modCase.findFirst({
      where: {
        id: interaction.options.getString("case_id", true).trim(),
        guildId: interaction.guildId!,
      },
    });
    if (!modCase) {
      await replyEphemeral(interaction, "No moderation case with that ID was found in this server.");
      return;
    }

    const [targetTag, moderatorTag, config] = await Promise.all([
      getDisplayTag(interaction.client, modCase.targetUserId),
      getDisplayTag(interaction.client, modCase.moderatorId),
      getGuildConfig(interaction.guildId!),
    ]);
    const embed = formatCaseEmbed(modCase, targetTag, moderatorTag);
    if (config?.moderationLogChannelId) {
      embed.addFields({
        name: "Log channel",
        value: `<#${config.moderationLogChannelId}>`,
        inline: true,
      });
    }
    await interaction.editReply({ embeds: [embed] });
  },
};
