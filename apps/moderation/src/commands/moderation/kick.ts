import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { createEmbed, type BotCommand } from "@devhub/shared";
import { createModerationCase } from "../../utils/caseManager.js";
import { hierarchyCheck } from "../../utils/hierarchyCheck.js";
import {
  fetchGuildMember,
  notifyModerationTarget,
  replyEphemeral,
  requireModerationStaff,
} from "../../utils/moderation.js";

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("kick")
    .setDescription("Kick a member from this server.")
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
    .addUserOption((option) =>
      option.setName("user").setDescription("Member to kick.").setRequired(true),
    )
    .addStringOption((option) =>
      option.setName("reason").setDescription("Reason for the kick.").setRequired(true).setMaxLength(500),
    ),
  async execute(interaction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!(await requireModerationStaff(interaction))) return;
    const user = interaction.options.getUser("user", true);
    const member = await fetchGuildMember(interaction, user.id);
    if (!member) {
      await replyEphemeral(interaction, "That user is not a member of this server.");
      return;
    }
    const hierarchyError = await hierarchyCheck(interaction, member, "kick");
    if (hierarchyError) {
      await replyEphemeral(interaction, hierarchyError);
      return;
    }
    const reason = interaction.options.getString("reason", true).trim();
    await notifyModerationTarget(
      user,
      [
        createEmbed("warning", {
          title: `Removed from ${interaction.guild!.name}`,
          description: `Reason: ${reason}`,
        }),
      ],
      { guildId: interaction.guildId!, userId: user.id, action: "KICK" },
    );
    await member.kick(reason);
    const result = await createModerationCase({
      guild: interaction.guild!,
      targetUserId: user.id,
      targetTag: user.tag,
      moderatorId: interaction.user.id,
      moderatorTag: interaction.user.tag,
      action: "KICK",
      reason,
    });
    await replyEphemeral(
      interaction,
      `Kicked **${user.tag}**. Case \`${result.modCase.id}\`.${result.logWarning ? ` ${result.logWarning}` : ""}`,
    );
  },
};
