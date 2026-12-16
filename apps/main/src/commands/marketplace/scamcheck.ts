import {
  MessageFlags,
  SlashCommandBuilder,
} from "discord.js";
import {
  createEmbed,
  createLogger,
  prisma,
  type BotCommand,
} from "@devhub/shared";
import { parseDiscordUserId } from "../../utils/scam-reports.js";

const logger = createLogger("SCAM CHECK");
const displayedRecordLimit = 5;

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("scamcheck")
    .setDescription("Check verified scam reports and vouches for a user.")
    .addUserOption((option) =>
      option.setName("user").setDescription("Select a server user."),
    )
    .addStringOption((option) =>
      option
        .setName("user_id")
        .setDescription("Or enter a raw Discord user ID.")
        .setMinLength(17)
        .setMaxLength(20),
    ),
  async execute(interaction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!interaction.inGuild() || !interaction.guildId) {
      await interaction.editReply({
        content: "Scam checks can only be run from a server.",
      });
      return;
    }
    const selectedUser = interaction.options.getUser("user");
    const rawId = interaction.options.getString("user_id");
    if (Boolean(selectedUser) === Boolean(rawId)) {
      await interaction.editReply({
        content: "Select exactly one target: either `user` or `user_id`.",
      });
      return;
    }

    const targetUserId = selectedUser?.id ?? parseDiscordUserId(rawId ?? "");
    if (!targetUserId) {
      await interaction.editReply({ content: "Provide a valid 17–20 digit Discord user ID." });
      return;
    }

    let targetName = selectedUser?.tag ?? targetUserId;
    let targetCreatedAt: Date | null = selectedUser?.createdAt ?? null;
    if (!selectedUser) {
      try {
        const user = await interaction.client.users.fetch(targetUserId);
        targetName = user.tag;
        targetCreatedAt = user.createdAt;
      } catch (error) {
        logger.warn("Could not fetch user details for scam lookup.", {
          error,
          guildId: interaction.guildId,
          targetUserId,
        });
      }
    }

    const where = {
      guildId: interaction.guildId,
      targetUserId,
    };
    const [verifiedRecords, otherRecords, verifiedCount, totalReports, vouchCount] =
      await Promise.all([
      prisma.scamRecord.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: 3,
      }),
      prisma.scamRecord.findMany({
        where: { ...where, status: { not: "VERIFIED" } },
        orderBy: { createdAt: "desc" },
        take: displayedRecordLimit,
      }),
      prisma.scamRecord.count({ where: { ...where, status: "VERIFIED" } }),
      prisma.scamRecord.count({ where }),
      prisma.vouch.count({ where: { guildId: where.guildId, targetId: targetUserId } }),
    ]);
    const records = [
      ...verifiedRecords,
      ...otherRecords.slice(0, displayedRecordLimit - verifiedRecords.length),
    ];

    const embed = createEmbed("neutral", {
      title: `Scam check: ${targetName}`,
      description: [
        `User ID: \`${targetUserId}\``,
        targetCreatedAt
          ? `Account created: <t:${Math.floor(targetCreatedAt.getTime() / 1000)}:F>`
          : "Account details could not be fetched.",
        `Verified scam reports: **${verifiedCount}** · Vouches: **${vouchCount}**`,
        totalReports > records.length
          ? `Showing ${records.length} of ${totalReports} submitted reports.`
          : `Submitted reports: **${totalReports}**`,
      ].join("\n"),
    });

    for (const record of records) {
      const reviewState =
        record.status === "VERIFIED"
          ? "Verified"
          : record.status === "DISMISSED"
            ? "Dismissed"
            : "Pending review";
      embed.addFields({
        name: `${reviewState} · ${record.id}`,
        value: [
          record.summary,
          `Evidence: ${record.evidenceUrl}`,
          record.reviewedAt
            ? `Reviewed <t:${Math.floor(record.reviewedAt.getTime() / 1000)}:R>`
            : `Reported <t:${Math.floor(record.createdAt.getTime() / 1000)}:R>`,
        ].join("\n"),
      });
    }
    if (selectedUser?.displayAvatarURL()) {
      embed.setThumbnail(selectedUser.displayAvatarURL());
    }
    await interaction.editReply({ embeds: [embed] });
  },
};
