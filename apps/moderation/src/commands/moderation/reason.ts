import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { prisma, type BotCommand } from "@devhub/shared";
import {
  replyEphemeral,
  requireModerationStaff,
} from "../../utils/moderation.js";

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("reason")
    .setDescription("Update the reason attached to a moderation case.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addStringOption((option) =>
      option
        .setName("case_id")
        .setDescription("ID of the moderation case.")
        .setRequired(true)
        .setMaxLength(30),
    )
    .addStringOption((option) =>
      option
        .setName("new_reason")
        .setDescription("Updated case reason.")
        .setRequired(true)
        .setMaxLength(500),
    ),
  async execute(interaction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!(await requireModerationStaff(interaction))) return;
    const caseId = interaction.options.getString("case_id", true).trim();
    const newReason = interaction.options.getString("new_reason", true).trim();
    const existing = await prisma.modCase.findFirst({
      where: { id: caseId, guildId: interaction.guildId! },
      select: { id: true },
    });
    if (!existing) {
      await replyEphemeral(interaction, "No moderation case with that ID was found in this server.");
      return;
    }

    await prisma.modCase.update({
      where: { id: existing.id },
      data: { reason: newReason },
    });
    await replyEphemeral(interaction, `Updated the reason for case \`${caseId}\`.`);
  },
};
