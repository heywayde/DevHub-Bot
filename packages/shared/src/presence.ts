import { ActivityType, type Client } from "discord.js";

type BotPresenceProfile = "main" | "moderation";

const presenceProfiles = {
  main: [
    { name: "Modmail support tickets", type: ActivityType.Watching },
    { name: "the DevHub Marketplace", type: ActivityType.Playing },
    { name: "the DevHub community", type: ActivityType.Listening },
  ],
  moderation: [
    { name: "server safety", type: ActivityType.Watching },
    { name: "by the rules", type: ActivityType.Playing },
    { name: "for suspicious activity", type: ActivityType.Watching },
  ],
} as const;

const rotationIntervalMs = 45_000;

export function startDevHubPresence(
  client: Client,
  profile: BotPresenceProfile,
): void {
  let activityIndex = 0;
  const activities = presenceProfiles[profile];

  const updatePresence = (): void => {
    const activity = activities[activityIndex];
    if (!activity || !client.user) return;

    client.user.setPresence({
      status: "online",
      activities: [{ name: activity.name, type: activity.type }],
    });
    activityIndex = (activityIndex + 1) % activities.length;
  };

  updatePresence();
  const timer = setInterval(updatePresence, rotationIntervalMs);
  timer.unref();
}
