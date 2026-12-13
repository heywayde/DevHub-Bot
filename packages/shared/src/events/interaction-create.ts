import { Events, MessageFlags } from "discord.js";
import type { BotEventModule } from "../types.js";
import { DevHubDiscordClient } from "../client.js";

export const event: BotEventModule = {
  register(client: DevHubDiscordClient): void {
    client.on(Events.InteractionCreate, async (interaction) => {
      if (!interaction.isChatInputCommand()) return;

      const command = client.commands.get(interaction.commandName);
      if (!command) {
        await interaction.reply({
          content: "That command is not available on this bot.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      try {
        await command.execute(interaction);
      } catch (error) {
        console.error(`Command /${interaction.commandName} failed:`, error);
        const content = "The command failed. Please try again later.";
        if (interaction.replied || interaction.deferred) {
          await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
        } else {
          await interaction.reply({ content, flags: MessageFlags.Ephemeral });
        }
      }
    });
  },
};
