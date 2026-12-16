import {
  DiscordAPIError,
  MessageFlags,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  type ChatInputCommandInteraction,
  type EmbedBuilder,
  type GuildMember,
  type User,
} from "discord.js";
import { getGuildConfig, logger } from "@devhub/shared";

export async function replyEphemeral(
  interaction: ChatInputCommandInteraction,
  content: string,
): Promise<void> {
  if (interaction.deferred || interaction.replied) {
    await interaction.editReply({ content });
    return;
  }
  await interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

export async function requireModerationStaff(
  interaction: ChatInputCommandInteraction,
): Promise<boolean> {
  if (!interaction.inGuild() || !interaction.guild) {
    await replyEphemeral(interaction, "This command can only be used in a server.");
    return false;
  }

  const permissions = interaction.memberPermissions;
  if (
    permissions?.has(PermissionFlagsBits.Administrator) ||
    permissions?.has(PermissionFlagsBits.ManageGuild)
  ) {
    return true;
  }

  const config = await getGuildConfig(interaction.guildId);
  if (!config?.moderatorRoleId) {
    await replyEphemeral(
      interaction,
      "Moderation is not configured. An administrator must set the moderator role with `/setup roles`.",
    );
    return false;
  }

  const member = await interaction.guild.members.fetch(interaction.user.id);
  if (!member.roles.cache.has(config.moderatorRoleId)) {
    await replyEphemeral(
      interaction,
      "You need the configured moderator role to use this command.",
    );
    return false;
  }
  return true;
}

export async function fetchGuildMember(
  interaction: ChatInputCommandInteraction,
  userId: string,
): Promise<GuildMember | null> {
  if (!interaction.guild) return null;
  try {
    return await interaction.guild.members.fetch(userId);
  } catch (error) {
    if (
      error instanceof DiscordAPIError &&
      error.code === RESTJSONErrorCodes.UnknownMember
    ) {
      return null;
    }
    throw error;
  }
}

export async function notifyModerationTarget(
  user: User,
  embeds: EmbedBuilder[],
  context: { guildId: string; userId: string; action: string },
): Promise<void> {
  try {
    await user.send({ embeds, allowedMentions: { parse: [] } });
  } catch (error) {
    logger.warn("Could not DM a moderation action notice.", { error, ...context });
  }
}

const maxTimeoutMs = 28 * 24 * 60 * 60 * 1000;

export function parseTimeoutDuration(value: string): number | null {
  const match = /^([1-9]\d*)(s|m|h|d)$/i.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2]?.toLowerCase();
  const multiplier =
    unit === "s"
      ? 1_000
      : unit === "m"
        ? 60_000
        : unit === "h"
          ? 3_600_000
          : 86_400_000;
  const durationMs = amount * multiplier;
  return Number.isSafeInteger(durationMs) && durationMs <= maxTimeoutMs
    ? durationMs
    : null;
}

export function formatTimeoutDuration(durationMs: number): string {
  if (durationMs % 86_400_000 === 0) return `${durationMs / 86_400_000}d`;
  if (durationMs % 3_600_000 === 0) return `${durationMs / 3_600_000}h`;
  if (durationMs % 60_000 === 0) return `${durationMs / 60_000}m`;
  return `${durationMs / 1_000}s`;
}
