import { Events } from "discord.js";
import type { BotEventModule } from "@devhub/shared";

export const event: BotEventModule = {
  register(client): void {
    client.once(Events.ClientReady, (readyClient) => {
      console.info(`Main bot logged in as ${readyClient.user.tag}.`);
    });
  },
};
