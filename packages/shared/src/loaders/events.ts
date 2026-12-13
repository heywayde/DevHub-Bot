import { readdir } from "node:fs/promises";
import { URL } from "node:url";
import type { BotEventModule } from "../types.js";
import { DevHubDiscordClient } from "../client.js";

export async function loadEvents(
  client: DevHubDiscordClient,
  directories: URL[],
  sharedEvents: BotEventModule[] = [],
): Promise<void> {
  for (const event of sharedEvents) {
    event.register(client);
  }

  for (const directory of directories) {
    const files = (await readdir(directory))
      .filter((file) => file.endsWith(".js"))
      .sort();

    for (const file of files) {
      const moduleUrl = new URL(file, directory);
      const eventModule: { event?: BotEventModule } = await import(moduleUrl.href);
      if (!eventModule.event) {
        throw new Error(`Event module ${moduleUrl.href} must export "event".`);
      }
      eventModule.event.register(client);
    }
  }
}
