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
  formatTimeoutDuration,
  notifyModerationTarget,
  parseTimeoutDuration,
  replyEphemeral,
  requireModerationStaff,
} from "../../utils/moderation.js";

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("timeout")
    .setDescription("Temporarily prevent a member from communicating.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) =>
      option.setName("user").setDescription("Member to timeout.").setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName("duration")
        .setDescription("Duration such as 10m, 1h, 1d, or 7d (maximum 28d).")
        .setRequired(true)
        .setMaxLength(10),
    )
    .addStringOption((option) =>
      option.setName("reason").setDescription("Reason for the timeout.").setRequired(true).setMaxLength(500),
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
    const durationInput = interaction.options.getString("duration", true);
    const durationMs = parseTimeoutDuration(durationInput);
    if (!durationMs) {
      await replyEphemeral(
        interaction,
        "Invalid duration. Use a value such as `10m`, `1h`, `1d`, or `7d`, up to `28d`.",
      );
      return;
    }
    const hierarchyError = await hierarchyCheck(interaction, member, "moderate");
    if (hierarchyError) {
      await replyEphemeral(interaction, hierarchyError);
      return;
    }
    const reason = interaction.options.getString("reason", true).trim();
    const duration = formatTimeoutDuration(durationMs);
    await member.timeout(durationMs, reason);
    await notifyModerationTarget(
      user,
      [
        createEmbed("warning", {
          title: `Timeout in ${interaction.guild!.name}`,
          description: `Duration: **${duration}**\nReason: ${reason}`,
        }),
      ],
      { guildId: interaction.guildId!, userId: user.id, action: "TIMEOUT" },
    );
    const result = await createModerationCase({
      guild: interaction.guild!,
      targetUserId: user.id,
      targetTag: user.tag,
      moderatorId: interaction.user.id,
      moderatorTag: interaction.user.tag,
      action: "TIMEOUT",
      reason,
      duration,
    });
    await replyEphemeral(
      interaction,
      `Timed out **${user.tag}** for ${duration}. Case \`${result.modCase.id}\`.${result.logWarning ? ` ${result.logWarning}` : ""}`,
    );
  },
};
