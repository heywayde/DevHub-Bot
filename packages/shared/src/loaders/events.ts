import { readdir } from "node:fs/promises";
import { URL } from "node:url";
import type { BotEventModule } from "../types.js";
import { DevHubDiscordClient } from "../client.js";

async function findEventFiles(directory: URL): Promise<URL[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => findEventFiles(new URL(`${entry.name}/`, directory))),
  );
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".js"))
    .map((entry) => new URL(entry.name, directory));

  return [...files, ...nested.flat()].sort((left, right) =>
    left.href.localeCompare(right.href),
  );
}

export async function loadEvents(
  client: DevHubDiscordClient,
  directories: URL[],
  sharedEvents: BotEventModule[] = [],
): Promise<void> {
  for (const event of sharedEvents) {
    event.register(client);
  }

  for (const directory of directories) {
    for (const moduleUrl of await findEventFiles(directory)) {
      const eventModule: { event?: BotEventModule } = await import(moduleUrl.href);
      if (!eventModule.event) {
        throw new Error(`Event module ${moduleUrl.href} must export "event".`);
      }
      eventModule.event.register(client);
    }
  }
}
