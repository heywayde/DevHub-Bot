import { readdir } from "node:fs/promises";
import { URL } from "node:url";
import type { BotCommand } from "../types.js";
import { DevHubDiscordClient } from "../client.js";

export async function loadCommands(
  client: DevHubDiscordClient,
  directories: URL[],
  sharedCommands: BotCommand[] = [],
): Promise<BotCommand[]> {
  const commands = [...sharedCommands];

  for (const directory of directories) {
    const files = (await readdir(directory))
      .filter((file) => file.endsWith(".js"))
      .sort();

    for (const file of files) {
      const moduleUrl = new URL(file, directory);
      const commandModule: { command?: BotCommand } = await import(moduleUrl.href);
      if (!commandModule.command) {
        throw new Error(`Command module ${moduleUrl.href} must export "command".`);
      }
      commands.push(commandModule.command);
    }
  }

  for (const command of commands) {
    const name = command.data.name;
    if (client.commands.has(name)) {
      throw new Error(`Duplicate slash command name: ${name}`);
    }
    client.commands.set(name, command);
  }

  return commands;
}
