import { Events, MessageFlags } from "discord.js";
import type { BotEventModule } from "../types.js";
import { DevHubDiscordClient } from "../client.js";
import { logger, modmailLogger } from "../logger/index.js";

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
        const commandLogger =
          ["reply", "close", "claim", "transfer", "unclaim"].includes(
            interaction.commandName,
          )
            ? modmailLogger
            : logger;
        commandLogger.error("Slash command execution failed.", {
          commandName: interaction.commandName,
          error,
          guildId: interaction.guildId,
        });
        const content = "The command failed. Please try again later.";
        try {
          if (interaction.deferred) {
            await interaction.editReply({ content });
          } else if (interaction.replied) {
            await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
          } else {
            await interaction.reply({ content, flags: MessageFlags.Ephemeral });
          }
        } catch (responseError) {
          commandLogger.error("Could not send slash command error response.", {
            commandName: interaction.commandName,
            error: responseError,
            guildId: interaction.guildId,
          });
        }
      }
    });
  },
};
