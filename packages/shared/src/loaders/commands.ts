import { readdir } from "node:fs/promises";
import { URL } from "node:url";
import type { BotCommand } from "../types.js";
import { DevHubDiscordClient } from "../client.js";

async function findCommandFiles(directory: URL): Promise<URL[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => findCommandFiles(new URL(`${entry.name}/`, directory))),
  );
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".js"))
    .map((entry) => new URL(entry.name, directory));

  return [...files, ...nested.flat()].sort((left, right) =>
    left.href.localeCompare(right.href),
  );
}

export async function loadCommands(
  client: DevHubDiscordClient,
  directories: URL[],
  sharedCommands: BotCommand[] = [],
): Promise<BotCommand[]> {
  const commands = [...sharedCommands];

  for (const directory of directories) {
    for (const moduleUrl of await findCommandFiles(directory)) {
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
