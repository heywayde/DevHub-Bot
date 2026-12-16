import { Events } from "discord.js";
import {
  createLogger,
  modmailLogger,
  startDevHubPresence,
  type BotEventModule,
} from "@devhub/shared";
import { recoverPendingModmail } from "../utils/modmail-relay.js";

const logger = createLogger("MAIN BOT");

export const event: BotEventModule = {
  register(client): void {
    client.once(Events.ClientReady, async (readyClient) => {
      logger.success("Gateway connection ready.", { bot: readyClient.user.tag });
      startDevHubPresence(client, "main");
      try {
        await recoverPendingModmail(client);
      } catch (error) {
        modmailLogger.error("Startup Modmail relay recovery failed.", { error });
      }
    });
  },
};
