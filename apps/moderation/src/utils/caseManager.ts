import {
  ChannelType,
  EmbedBuilder,
  type Guild,
} from "discord.js";
import {
  createLogger,
  createEmbed,
  getGuildConfig,
  prisma,
} from "@devhub/shared";
import type { ModCase } from "@prisma/client";

const logger = createLogger("MODERATION SYSTEM");

export interface CreateModerationCaseInput {
  guild: Guild;
  targetUserId: string;
  targetTag: string;
  moderatorId: string;
  moderatorTag: string;
  action: string;
  reason: string;
  duration?: string;
}

export interface CreatedModerationCase {
  modCase: ModCase;
  embed: EmbedBuilder;
  logWarning?: string;
}

export function formatCaseEmbed(
  modCase: ModCase,
  targetTag: string,
  moderatorTag: string,
  duration?: string,
): EmbedBuilder {
  const storedDuration = /^(.+) \((\d+[smhd])\)$/.exec(modCase.action);
  const action = storedDuration?.[1] ?? modCase.action;
  const resolvedDuration = duration ?? storedDuration?.[2];
  const variant =
    action === "UNBAN"
      ? "success"
      : action === "WARN" || action === "TIMEOUT"
        ? "warning"
        : "danger";
  return createEmbed(variant, {
    title: `Moderation Case ${modCase.id}`,
    fields: [
      { name: "Action", value: action, inline: true },
      {
        name: "Target",
        value: `${targetTag} (${modCase.targetUserId})`,
        inline: true,
      },
      {
        name: "Moderator",
        value: `${moderatorTag} (${modCase.moderatorId})`,
        inline: true,
      },
      ...(resolvedDuration
        ? [{ name: "Duration", value: resolvedDuration, inline: true }]
        : []),
      { name: "Reason", value: modCase.reason || "No reason provided" },
      {
        name: "Timestamp",
        value: `<t:${Math.floor(modCase.createdAt.getTime() / 1000)}:F>`,
        inline: true,
      },
    ],
  });
}

export async function createModerationCase(
  input: CreateModerationCaseInput,
): Promise<CreatedModerationCase> {
  const modCase = await prisma.modCase.create({
    data: {
      guildId: input.guild.id,
      targetUserId: input.targetUserId,
      moderatorId: input.moderatorId,
      action: input.duration
        ? `${input.action} (${input.duration})`
        : input.action,
      reason: input.reason,
    },
  });
  const embed = formatCaseEmbed(
    modCase,
    input.targetTag,
    input.moderatorTag,
    input.duration,
  );
  const config = await getGuildConfig(input.guild.id);
  if (!config?.moderationLogChannelId) {
    const logWarning =
      "The case was saved, but no moderation log channel is configured.";
    logger.warn(logWarning, { guildId: input.guild.id, caseId: modCase.id });
    return { modCase, embed, logWarning };
  }

  try {
    const logChannel = await input.guild.channels.fetch(
      config.moderationLogChannelId,
    );
    if (
      !logChannel ||
      logChannel.type !== ChannelType.GuildText ||
      !logChannel.isSendable()
    ) {
      const logWarning =
        "The case was saved, but the configured moderation log channel is unavailable or not sendable.";
      logger.warn(logWarning, {
        guildId: input.guild.id,
        caseId: modCase.id,
        channelId: config.moderationLogChannelId,
      });
      return { modCase, embed, logWarning };
    }

    await logChannel.send({ embeds: [embed] });
  } catch (error) {
    const logWarning = "The case was saved, but posting to the moderation log failed.";
    logger.error(logWarning, {
      error,
      guildId: input.guild.id,
      caseId: modCase.id,
      channelId: config.moderationLogChannelId,
    });
    return { modCase, embed, logWarning };
  }
  return { modCase, embed };
}
