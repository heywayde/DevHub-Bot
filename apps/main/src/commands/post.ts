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
import { buildPostIntro, createPostSession, finishPostSession } from "../utils/posting.js";

const logger = createLogger("MARKETPLACE");

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("post")
    .setDescription("Create, repost, or delete a Marketplace post in DMs.")
    .setDefaultMemberPermissions(PermissionFlagsBits.SendMessages),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (
      !interaction.inGuild() ||
      !interaction.guild ||
      interaction.guildId !== requireEnv("SUPPORT_GUILD_ID")
    ) {
      await interaction.reply({
        content: "Marketplace posts can only be managed from the DevHub support server.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const session = createPostSession(interaction.user.id, interaction.guildId);
    try {
      const dm = await interaction.user.createDM();
      await dm.send(buildPostIntro(session.id));
    } catch (error) {
      finishPostSession(session.id);
      logger.error("Could not start a Marketplace post DM.", {
        error,
        guildId: interaction.guildId,
        userId: interaction.user.id,
      });
      await interaction.editReply({
        content: "I could not DM you. Enable direct messages from this server and run `/post` again.",
      });
      return;
    }
    await interaction.editReply({
      content: "I sent the Marketplace menu to your DMs. The session expires after 10 minutes of inactivity.",
    });
  },
};
