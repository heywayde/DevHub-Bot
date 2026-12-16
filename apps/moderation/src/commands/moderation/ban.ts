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

function parseUserId(value: string): string | null {
  const mention = /^<@!?(\d+)>$/.exec(value.trim());
  const userId = mention?.[1] ?? value.trim();
  return /^\d{17,20}$/.test(userId) ? userId : null;
}

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("ban")
    .setDescription("Ban a server member or ban a user by ID.")
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addStringOption((option) =>
      option.setName("user").setDescription("Member, mention, or user ID.").setRequired(true).setMaxLength(32),
    )
    .addStringOption((option) =>
      option.setName("reason").setDescription("Reason for the ban.").setRequired(true).setMaxLength(500),
    )
    .addIntegerOption((option) =>
      option
        .setName("delete_days")
        .setDescription("Delete this many days of recent messages (0-7).")
        .setMinValue(0)
        .setMaxValue(7),
    ),
  async execute(interaction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!(await requireModerationStaff(interaction))) return;
    const botMember =
      interaction.guild!.members.me ?? (await interaction.guild!.members.fetchMe());
    if (!botMember.permissions.has(PermissionFlagsBits.BanMembers)) {
      await replyEphemeral(interaction, "The bot needs the Ban Members permission to ban users.");
      return;
    }
    const userId = parseUserId(interaction.options.getString("user", true));
    if (!userId) {
      await replyEphemeral(interaction, "Provide a valid user ID or user mention.");
      return;
    }
    const member = await fetchGuildMember(interaction, userId);
    if (member) {
      const hierarchyError = await hierarchyCheck(interaction, member, "ban");
      if (hierarchyError) {
        await replyEphemeral(interaction, hierarchyError);
        return;
      }
    } else if (userId === interaction.user.id) {
      await replyEphemeral(interaction, "You cannot target yourself.");
      return;
    } else if (userId === interaction.guild!.ownerId) {
      await replyEphemeral(interaction, "The server owner cannot be targeted.");
      return;
    } else if (userId === interaction.client.user?.id) {
      await replyEphemeral(interaction, "You cannot target the bot.");
      return;
    }

    const reason = interaction.options.getString("reason", true).trim();
    if (member) {
      await notifyModerationTarget(
        member.user,
        [
          createEmbed("danger", {
            title: `Banned from ${interaction.guild!.name}`,
            description: `Reason: ${reason}`,
          }),
        ],
        { guildId: interaction.guildId!, userId, action: "BAN" },
      );
    }
    const deleteDays = interaction.options.getInteger("delete_days") ?? 0;
    await interaction.guild!.members.ban(userId, {
      reason,
      deleteMessageSeconds: deleteDays * 24 * 60 * 60,
    });
    const result = await createModerationCase({
      guild: interaction.guild!,
      targetUserId: userId,
      targetTag: member?.user.tag ?? userId,
      moderatorId: interaction.user.id,
      moderatorTag: interaction.user.tag,
      action: "BAN",
      reason,
    });
    await replyEphemeral(
      interaction,
      `Banned **${member?.user.tag ?? userId}**. Case \`${result.modCase.id}\`.${result.logWarning ? ` ${result.logWarning}` : ""}`,
    );
  },
};
