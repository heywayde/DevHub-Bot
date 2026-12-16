import {
  PermissionFlagsBits,
  type GuildMember,
} from "discord.js";
import type { ChatInputCommandInteraction } from "discord.js";

export type ModerationTargetAction = "warn" | "moderate" | "kick" | "ban";

export async function hierarchyCheck(
  interaction: ChatInputCommandInteraction,
  target: GuildMember,
  action: ModerationTargetAction,
): Promise<string | null> {
  const guild = interaction.guild;
  if (!guild) return "This command can only be used in a server.";
  if (target.id === interaction.user.id) {
    return "You cannot target yourself.";
  }
  if (target.id === interaction.client.user?.id) {
    return "You cannot target the bot.";
  }
  if (target.id === guild.ownerId) {
    return "The server owner cannot be targeted.";
  }

  const executor = await guild.members.fetch(interaction.user.id);
  if (executor.roles.highest.comparePositionTo(target.roles.highest) <= 0) {
    return "Your highest role must be higher than the target's highest role.";
  }

  const botMember = guild.members.me ?? (await guild.members.fetchMe());
  if (botMember.roles.highest.comparePositionTo(target.roles.highest) <= 0) {
    return "The bot's highest role must be higher than the target's highest role.";
  }

  if (
    action === "moderate" &&
    (!botMember.permissions.has(PermissionFlagsBits.ModerateMembers) ||
      !target.moderatable)
  ) {
    return "The bot cannot timeout this member. Check its Moderate Members permission and role position.";
  }
  if (action === "kick" && !target.kickable) {
    return "The bot cannot kick this member. Check its Kick Members permission and role position.";
  }
  if (action === "ban" && !target.bannable) {
    return "The bot cannot ban this member. Check its Ban Members permission and role position.";
  }
  return null;
}
