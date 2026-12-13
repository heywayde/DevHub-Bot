import {
  Client,
  Collection,
  GatewayIntentBits,
  Partials,
} from "discord.js";
import type { BotCommand } from "./types.js";

export class DevHubDiscordClient extends Client {
  readonly commands = new Collection<string, BotCommand>();

  constructor(intents: GatewayIntentBits[]) {
    super({
      intents,
      partials: [Partials.Channel],
    });
  }
}
