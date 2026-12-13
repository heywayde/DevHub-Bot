import { SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";
import type { BotCommand } from "@devhub/shared";

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("ping")
    .setDescription("Check whether the main DevHub bot is responding."),
  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.reply(`Pong! ${interaction.client.ws.ping}ms`);
  },
};
