import {
  DiscordAPIError,
  MessageFlags,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  SlashCommandBuilder,
} from "discord.js";
import type { BotCommand } from "@devhub/shared";
import { createModerationCase } from "../../utils/caseManager.js";
import {
  replyEphemeral,
  requireModerationStaff,
} from "../../utils/moderation.js";

function isUnknownBan(error: unknown): boolean {
  return (
    error instanceof DiscordAPIError &&
    error.code === RESTJSONErrorCodes.UnknownBan
  );
}

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("unban")
    .setDescription("Remove a user's ban from this server.")
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addStringOption((option) =>
      option
        .setName("user_id")
        .setDescription("ID of the banned user.")
        .setRequired(true)
        .setMinLength(17)
        .setMaxLength(20),
    )
    .addStringOption((option) =>
      option.setName("reason").setDescription("Reason for unbanning.").setMaxLength(500),
    ),
  async execute(interaction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!(await requireModerationStaff(interaction))) return;
    const botMember =
      interaction.guild!.members.me ?? (await interaction.guild!.members.fetchMe());
    if (!botMember.permissions.has(PermissionFlagsBits.BanMembers)) {
      await replyEphemeral(interaction, "The bot needs the Ban Members permission to unban users.");
      return;
    }
    const userId = interaction.options.getString("user_id", true).trim();
    if (!/^\d{17,20}$/.test(userId)) {
      await replyEphemeral(interaction, "Provide a valid Discord user ID.");
      return;
    }

    let bannedUser;
    try {
      bannedUser = await interaction.guild!.bans.fetch(userId);
    } catch (error) {
      if (isUnknownBan(error)) {
        await replyEphemeral(interaction, "That user is not currently banned.");
        return;
      }
      throw error;
    }

    const reason =
      interaction.options.getString("reason")?.trim() || "No reason provided";
    await interaction.guild!.members.unban(userId, reason);
    const result = await createModerationCase({
      guild: interaction.guild!,
      targetUserId: userId,
      targetTag: bannedUser.user.tag,
      moderatorId: interaction.user.id,
      moderatorTag: interaction.user.tag,
      action: "UNBAN",
      reason,
    });
    await replyEphemeral(
      interaction,
      `Unbanned **${bannedUser.user.tag}**. Case \`${result.modCase.id}\`.${result.logWarning ? ` ${result.logWarning}` : ""}`,
    );
  },
};
