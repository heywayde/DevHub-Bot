import { GatewayIntentBits } from "discord.js";
import {
  DevHubDiscordClient,
  createLogger,
  loadCommands,
  loadEvents,
  prisma,
  requireEnv,
} from "@devhub/shared";
import { command as setupCommand } from "@devhub/shared/commands/setup";
import { event as interactionCreateEvent } from "@devhub/shared/events/interaction-create";

const mainLogger = createLogger("MAIN BOT");

async function start(): Promise<void> {
  const client = new DevHubDiscordClient([
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages,
  ]);
  requireEnv("SUPPORT_GUILD_ID");
  await loadCommands(
    client,
    [new URL("./commands/", import.meta.url)],
    [setupCommand],
  );
  await loadEvents(
    client,
    [new URL("./events/", import.meta.url)],
    [interactionCreateEvent],
  );

  await client.login(requireEnv("MAIN_BOT_TOKEN"));
  mainLogger.success("Bot is online.");

  const shutdown = async (signal: string): Promise<void> => {
    mainLogger.info("Shutting down.", { signal });
    client.destroy();
    await prisma.$disconnect();
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
}

start().catch((error: unknown) => {
  mainLogger.error("Failed to start the bot.", { error });
  process.exitCode = 1;
});
