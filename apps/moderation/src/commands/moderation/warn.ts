import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import {
  createEmbed,
  type BotCommand,
} from "@devhub/shared";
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
    .setName("warn")
    .setDescription("Issue a formal warning to a server member.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) =>
      option.setName("user").setDescription("Member to warn.").setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName("reason")
        .setDescription("Reason for the warning.")
        .setRequired(true)
        .setMaxLength(500),
    ),
  async execute(interaction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!(await requireModerationStaff(interaction))) return;
    const user = interaction.options.getUser("user", true);
    const reason = interaction.options.getString("reason", true).trim();
    const member = await fetchGuildMember(interaction, user.id);
    if (!member) {
      await replyEphemeral(interaction, "That user is not a member of this server.");
      return;
    }
    const hierarchyError = await hierarchyCheck(interaction, member, "warn");
    if (hierarchyError) {
      await replyEphemeral(interaction, hierarchyError);
      return;
    }

    await notifyModerationTarget(
      user,
      [
        createEmbed("warning", {
          title: `Warning from ${interaction.guild!.name}`,
          description: reason,
        }),
      ],
      { guildId: interaction.guildId!, userId: user.id, action: "WARN" },
    );
    const result = await createModerationCase({
      guild: interaction.guild!,
      targetUserId: user.id,
      targetTag: user.tag,
      moderatorId: interaction.user.id,
      moderatorTag: interaction.user.tag,
      action: "WARN",
      reason,
    });
    await replyEphemeral(
      interaction,
      `Warning recorded as case \`${result.modCase.id}\`.${result.logWarning ? ` ${result.logWarning}` : ""}`,
    );
  },
};
