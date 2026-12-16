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

const moderationLogger = createLogger("MODERATION BOT");

async function start(): Promise<void> {
  const client = new DevHubDiscordClient([
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildModeration,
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

  await client.login(requireEnv("MOD_BOT_TOKEN"));
  moderationLogger.success("Bot is online.");

  const shutdown = async (signal: string): Promise<void> => {
    moderationLogger.info("Shutting down.", { signal });
    client.destroy();
    await prisma.$disconnect();
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
}

start().catch((error: unknown) => {
  moderationLogger.error("Failed to start the bot.", { error });
  process.exitCode = 1;
});
