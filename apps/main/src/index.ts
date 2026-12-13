import { GatewayIntentBits } from "discord.js";
import {
  DevHubDiscordClient,
  loadCommands,
  loadEvents,
  prisma,
  requireEnv,
} from "@devhub/shared";
import { command as setupCommand } from "@devhub/shared/commands/setup";
import { event as interactionCreateEvent } from "@devhub/shared/events/interaction-create";

async function start(): Promise<void> {
  const client = new DevHubDiscordClient([
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
  ]);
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
  console.info("DevHub main bot is online.");

  const shutdown = async (signal: string): Promise<void> => {
    console.info(`Received ${signal}; shutting down the main bot.`);
    client.destroy();
    await prisma.$disconnect();
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
}

start().catch((error: unknown) => {
  console.error("Failed to start the main bot:", error);
  process.exitCode = 1;
});
