import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import {
  createLogger,
  requireEnv,
  type BotCommand,
} from "@devhub/shared";
import {
  buildRepostCategoryPrompt,
  createPostSession,
  finishPostSession,
} from "../utils/posting.js";
import { postRepostCooldownHours } from "../config/posting.js";

const logger = createLogger("MARKETPLACE");

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("repost")
    .setDescription("Repost one of your approved Marketplace posts.")
    .setDefaultMemberPermissions(PermissionFlagsBits.SendMessages),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (
      !interaction.inGuild() ||
      !interaction.guild ||
      interaction.guildId !== requireEnv("SUPPORT_GUILD_ID")
    ) {
      await interaction.reply({
        content: "Marketplace posts can only be reposted from the DevHub support server.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const session = createPostSession(interaction.user.id, interaction.guildId);
    try {
      const dm = await interaction.user.createDM();
      await dm.send(buildRepostCategoryPrompt(session.id));
    } catch (error) {
      finishPostSession(session.id);
      logger.error("Could not start a Marketplace repost DM.", {
        error,
        guildId: interaction.guildId,
        userId: interaction.user.id,
      });
      await interaction.editReply({
        content: "I could not DM you. Enable direct messages from this server and run `/repost` again.",
      });
      return;
    }
    await interaction.editReply({
      content: `I sent the repost selector to your DMs. Posts can be reposted every ${postRepostCooldownHours} hours.`,
    });
  },
};
