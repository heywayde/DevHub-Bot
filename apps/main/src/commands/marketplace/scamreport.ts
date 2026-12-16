import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import type { BotCommand } from "@devhub/shared";
import {
  isValidEvidenceUrl,
  parseDiscordUserId,
  submitScamReport,
} from "../../utils/scam-reports.js";

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("scamreport")
    .setDescription("Submit a scam report for staff review.")
    .setDefaultMemberPermissions(PermissionFlagsBits.SendMessages)
    .addStringOption((option) =>
      option
        .setName("target_id")
        .setDescription("The reported user's Discord ID.")
        .setRequired(true)
        .setMinLength(17)
        .setMaxLength(20),
    )
    .addStringOption((option) =>
      option
        .setName("summary")
        .setDescription("A concise description of the incident.")
        .setRequired(true)
        .setMaxLength(300),
    )
    .addStringOption((option) =>
      option
        .setName("evidence_url")
        .setDescription("Public URL for supporting evidence.")
        .setRequired(true)
        .setMaxLength(512),
    ),
  async execute(interaction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!interaction.inGuild() || !interaction.guild) {
      await interaction.editReply({
        content: "Scam reports can only be submitted from a server.",
      });
      return;
    }
    const targetUserId = parseDiscordUserId(
      interaction.options.getString("target_id", true),
    );
    if (!targetUserId) {
      await interaction.editReply({
        content: "Provide a valid 17–20 digit Discord user ID.",
      });
      return;
    }
    const evidenceUrl = interaction.options.getString("evidence_url", true).trim();
    if (!isValidEvidenceUrl(evidenceUrl)) {
      await interaction.editReply({
        content: "Evidence must be a valid HTTP or HTTPS URL no longer than 512 characters.",
      });
      return;
    }
    const result = await submitScamReport({
      guild: interaction.guild,
      targetUserId,
      reporterId: interaction.user.id,
      summary: interaction.options.getString("summary", true).trim(),
      evidenceUrl,
    });
    await interaction.editReply({
      content: result.ok
        ? `Report submitted for staff review. Report ID: \`${result.record.id}\`.`
        : result.message,
    });
  },
};
