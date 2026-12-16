import { GatewayIntentBits, REST, Routes } from "discord.js";
import {
  createLogger,
  DevHubDiscordClient,
  loadCommands,
  optionalEnv,
  requireEnv,
} from "@devhub/shared";
import { command as setupCommand } from "@devhub/shared/commands/setup";

const logger = createLogger("MODERATION BOT");

async function deployCommands(): Promise<void> {
  const client = new DevHubDiscordClient([GatewayIntentBits.Guilds]);
  const commands = await loadCommands(
    client,
    [new URL("./commands/", import.meta.url)],
    [setupCommand],
  );
  const rest = new REST({ version: "10" }).setToken(requireEnv("MOD_BOT_TOKEN"));
  const clientId = requireEnv("MOD_CLIENT_ID");
  const guildId = optionalEnv("MOD_GUILD_ID");
  const route = guildId
    ? Routes.applicationGuildCommands(clientId, guildId)
    : Routes.applicationCommands(clientId);

  await rest.put(route, { body: commands.map(({ data }) => data.toJSON()) });
  logger.success("Slash commands deployed.", {
    count: commands.length,
    guildId: guildId ?? "global",
  });
}

deployCommands().catch((error: unknown) => {
  logger.error("Slash command deployment failed.", { error });
  process.exitCode = 1;
});
