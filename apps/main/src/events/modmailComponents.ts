import { Events } from "discord.js";
import {
  modmailLogger,
  type BotEventModule,
} from "@devhub/shared";
import { handleModmailComponent } from "../utils/modmail-intake.js";

export const event: BotEventModule = {
  register(client): void {
    client.on(Events.InteractionCreate, async (interaction) => {
      if (!interaction.isButton() && !interaction.isStringSelectMenu()) return;

      try {
        await handleModmailComponent(client, interaction);
      } catch (error) {
        modmailLogger.error("Modmail intake interaction failed.", {
          error,
          userId: interaction.user.id,
          customId: interaction.customId,
        });
        try {
          if (interaction.deferred || interaction.replied) {
            await interaction.message.edit({
              content: "Modmail could not process that selection. Please send a new message to try again.",
              embeds: [],
              components: [],
            });
          } else {
            await interaction.reply({
              content: "Modmail could not process that selection. Please send a new message to try again.",
            });
          }
        } catch (notificationError) {
          modmailLogger.error("Could not display the Modmail interaction error.", {
            error: notificationError,
            userId: interaction.user.id,
            customId: interaction.customId,
          });
        }
      }
    });
  },
};
