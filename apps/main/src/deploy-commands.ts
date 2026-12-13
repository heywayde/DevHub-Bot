import { GatewayIntentBits, REST, Routes } from "discord.js";
import {
  DevHubDiscordClient,
  loadCommands,
  optionalEnv,
  requireEnv,
} from "@devhub/shared";
import { command as setupCommand } from "@devhub/shared/commands/setup";

async function deployCommands(): Promise<void> {
  const client = new DevHubDiscordClient([GatewayIntentBits.Guilds]);
  const commands = await loadCommands(
    client,
    [new URL("./commands/", import.meta.url)],
    [setupCommand],
  );
  const rest = new REST({ version: "10" }).setToken(requireEnv("MAIN_BOT_TOKEN"));
  const clientId = requireEnv("MAIN_CLIENT_ID");
  const guildId = optionalEnv("MAIN_GUILD_ID");
  const route = guildId
    ? Routes.applicationGuildCommands(clientId, guildId)
    : Routes.applicationCommands(clientId);

  await rest.put(route, { body: commands.map(({ data }) => data.toJSON()) });
  console.info(
    `Deployed ${commands.length} main-bot command(s)${guildId ? ` to guild ${guildId}` : ""}.`,
  );
}

deployCommands().catch((error: unknown) => {
  console.error("Failed to deploy main-bot commands:", error);
  process.exitCode = 1;
});
