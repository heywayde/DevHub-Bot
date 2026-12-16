import { Events } from "discord.js";
import {
  createLogger,
  startDevHubPresence,
  type BotEventModule,
} from "@devhub/shared";

const logger = createLogger("MODERATION BOT");

export const event: BotEventModule = {
  register(client): void {
    client.once(Events.ClientReady, (readyClient) => {
      logger.success("Gateway connection ready.", { bot: readyClient.user.tag });
      startDevHubPresence(client, "moderation");
    });
  },
};
