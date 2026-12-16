import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { createEmbed, prisma, type BotCommand } from "@devhub/shared";
import {
  replyEphemeral,
  requireModerationStaff,
} from "../../utils/moderation.js";

const historyLimit = 5;

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("history")
    .setDescription("Show the moderation history for a member.")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((option) =>
      option.setName("user").setDescription("Member to look up.").setRequired(true),
    ),
  async execute(interaction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!(await requireModerationStaff(interaction))) return;
    const user = interaction.options.getUser("user", true);
    const cases = await prisma.modCase.findMany({
      where: { guildId: interaction.guildId!, targetUserId: user.id },
      orderBy: { createdAt: "desc" },
      take: historyLimit,
    });
    const total = await prisma.modCase.count({
      where: { guildId: interaction.guildId!, targetUserId: user.id },
    });
    const embed = createEmbed("neutral", {
      title: `Moderation history: ${user.tag}`,
      description:
        total === 0
          ? "No moderation cases were found."
          : `Total cases: **${total}**. Showing the ${cases.length} most recent.`,
    });

    for (const modCase of cases) {
      embed.addFields({
        name: `${modCase.action} · ${modCase.id}`,
        value: [
          `<t:${Math.floor(modCase.createdAt.getTime() / 1000)}:f>`,
          `Reason: ${(modCase.reason || "No reason provided").slice(0, 850)}`,
        ].join("\n"),
      });
    }
    await interaction.editReply({ embeds: [embed] });
  },
};
