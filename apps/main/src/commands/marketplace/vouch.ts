import {
  MessageFlags,
  SlashCommandBuilder,
} from "discord.js";
import { Prisma } from "@prisma/client";
import {
  createEmbed,
  createLogger,
  getOrCreateGuildConfig,
  prisma,
  type BotCommand,
} from "@devhub/shared";

const vouchCooldownMs = 24 * 60 * 60 * 1000;
const logger = createLogger("VOUCH");

class VouchRuleError extends Error {}

function formatRemaining(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return hours > 0
    ? `${hours}h ${remainingMinutes}m`
    : `${remainingMinutes}m`;
}

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("vouch")
    .setDescription("Leave a lightweight reputation vouch for a user.")
    .addUserOption((option) =>
      option.setName("user").setDescription("User you are vouching for.").setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName("note")
        .setDescription("Briefly describe your experience.")
        .setRequired(true)
        .setMaxLength(300),
    ),
  async execute(interaction): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!interaction.inGuild()) {
      await interaction.editReply({ content: "Vouches can only be submitted in a server." });
      return;
    }
    const target = interaction.options.getUser("user", true);
    if (target.id === interaction.user.id) {
      await interaction.editReply({ content: "You cannot vouch for yourself." });
      return;
    }
    if (target.bot) {
      await interaction.editReply({ content: "Vouches are only available for human users." });
      return;
    }
    const note = interaction.options.getString("note", true).trim();
    if (!note) {
      await interaction.editReply({ content: "The vouch note cannot be empty." });
      return;
    }
    await getOrCreateGuildConfig(interaction.guildId!);

    let vouchId: string;
    try {
      const vouch = await prisma.$transaction(
        async (transaction) => {
          const existing = await transaction.vouch.findUnique({
            where: {
              guildId_targetId_reviewerId: {
                guildId: interaction.guildId!,
                targetId: target.id,
                reviewerId: interaction.user.id,
              },
            },
            select: { id: true },
          });
          if (existing) {
            throw new VouchRuleError("You have already vouched for this user.");
          }

          const latest = await transaction.vouch.findFirst({
            where: {
              guildId: interaction.guildId!,
              reviewerId: interaction.user.id,
            },
            orderBy: { createdAt: "desc" },
            select: { createdAt: true },
          });
          if (latest) {
            const remaining =
              vouchCooldownMs - (Date.now() - latest.createdAt.getTime());
            if (remaining > 0) {
              throw new VouchRuleError(
                `You can submit another vouch in ${formatRemaining(remaining)}.`,
              );
            }
          }

          return transaction.vouch.create({
            data: {
              guildId: interaction.guildId!,
              targetId: target.id,
              reviewerId: interaction.user.id,
              note,
            },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
      vouchId = vouch.id;
    } catch (error) {
      if (error instanceof VouchRuleError) {
        await interaction.editReply({ content: error.message });
        return;
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        await interaction.editReply({
          content: "You have already vouched for this user.",
        });
        return;
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2034"
      ) {
        await interaction.editReply({
          content: "Another vouch was submitted at the same time. Please retry shortly.",
        });
        return;
      }
      throw error;
    }

    let count: number | null;
    try {
      count = await prisma.vouch.count({
        where: { guildId: interaction.guildId!, targetId: target.id },
      });
    } catch (error) {
      logger.error("Vouch was saved, but its updated total could not be fetched.", {
        error,
        guildId: interaction.guildId,
        targetId: target.id,
        vouchId,
      });
      count = null;
    }
    await interaction.editReply({
      embeds: [
        createEmbed("success", {
          title: "Vouch submitted",
          description:
            count === null
              ? `Your vouch for **${target.tag}** was recorded, but the updated total is temporarily unavailable.`
              : `Your vouch for **${target.tag}** was recorded. They now have **${count}** vouch${count === 1 ? "" : "es"}.`,
        }),
      ],
    });
  },
};
