import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  type Guild,
} from "discord.js";
import {
  createEmbed,
  createLogger,
  getGuildConfig,
  prisma,
} from "@devhub/shared";
import type { ScamRecord, ScamRecordStatus } from "@prisma/client";

const logger = createLogger("SCAM REPORTS");

export function parseDiscordUserId(value: string): string | null {
  const mention = /^<@!?(\d+)>$/.exec(value.trim());
  const userId = mention?.[1] ?? value.trim();
  return /^\d{17,20}$/.test(userId) ? userId : null;
}

export function isValidEvidenceUrl(value: string): boolean {
  if (value.length > 512) return false;
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.hostname.length > 0 &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

function scamStatusLabel(status: ScamRecordStatus): string {
  switch (status) {
    case "PENDING":
      return "Pending review";
    case "VERIFIED":
      return "Verified scam report";
    case "DISMISSED":
      return "Dismissed";
  }
}

export function buildScamReviewEmbed(record: ScamRecord): EmbedBuilder {
  const embed = createEmbed(
    record.status === "VERIFIED"
      ? "danger"
      : record.status === "DISMISSED"
        ? "neutral"
        : "warning",
    {
      title: scamStatusLabel(record.status),
      fields: [
        { name: "Target user ID", value: record.targetUserId, inline: true },
        { name: "Reporter", value: `<@${record.reporterId}>`, inline: true },
        { name: "Summary", value: record.summary },
        { name: "Evidence", value: record.evidenceUrl },
        ...(record.sourceListingId
          ? [{ name: "Related listing", value: record.sourceListingId }]
          : []),
        ...(record.reviewedById
          ? [{ name: "Reviewed by", value: `<@${record.reviewedById}>`, inline: true }]
          : []),
        ...(record.reviewedAt
          ? [{
              name: "Reviewed at",
              value: `<t:${Math.floor(record.reviewedAt.getTime() / 1000)}:F>`,
              inline: true,
            }]
          : []),
      ],
    },
  );
  embed.setFooter({ text: `Scam report ID: ${record.id}` });
  return embed;
}

export function buildScamReviewButtons(
  record: ScamRecord,
): ActionRowBuilder<ButtonBuilder>[] {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`scam-review:verify:${record.id}`)
        .setLabel("Verify Scam")
        .setStyle(ButtonStyle.Danger)
        .setDisabled(record.status !== "PENDING"),
      new ButtonBuilder()
        .setCustomId(`scam-review:dismiss:${record.id}`)
        .setLabel("Dismiss")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(record.status !== "PENDING"),
    ),
  ];
}

async function getReviewChannel(guild: Guild) {
  const config = await getGuildConfig(guild.id);
  if (!config?.scamReviewChannelId) {
    return {
      channel: null,
      message: "Scam review channel is not configured. Ask an administrator to set it using `/setup channels`.",
    };
  }
  const channel = await guild.channels.fetch(config.scamReviewChannelId);
  if (!channel || channel.type !== ChannelType.GuildText || !channel.isSendable()) {
    return {
      channel: null,
      message: "The configured scam review channel is unavailable or not a text channel.",
    };
  }
  const botMember = guild.members.me ?? (await guild.members.fetchMe());
  const permissions = channel.permissionsFor(botMember);
  if (
    !permissions?.has(PermissionFlagsBits.SendMessages) ||
    !permissions.has(PermissionFlagsBits.EmbedLinks)
  ) {
    return {
      channel: null,
      message: "The bot needs Send Messages and Embed Links in the scam review channel.",
    };
  }
  return { channel, message: null };
}

export type SubmitScamReportResult =
  | { ok: true; record: ScamRecord }
  | { ok: false; message: string };

export async function submitScamReport(input: {
  guild: Guild;
  targetUserId: string;
  reporterId: string;
  summary: string;
  evidenceUrl: string;
  sourceListingId?: string;
}): Promise<SubmitScamReportResult> {
  const review = await getReviewChannel(input.guild);
  if (!review.channel) {
    return { ok: false, message: review.message ?? "Review channel is unavailable." };
  }
  const record = await prisma.scamRecord.create({
    data: {
      guildId: input.guild.id,
      targetUserId: input.targetUserId,
      reporterId: input.reporterId,
      summary: input.summary,
      evidenceUrl: input.evidenceUrl,
      sourceListingId: input.sourceListingId,
      reviewChannelId: review.channel.id,
    },
  });

  let reviewMessageId: string | null = null;
  try {
    const message = await review.channel.send({
      embeds: [buildScamReviewEmbed(record)],
      components: buildScamReviewButtons(record),
      allowedMentions: { parse: [] },
    });
    reviewMessageId = message.id;
    const updated = await prisma.scamRecord.update({
      where: { id: record.id },
      data: { reviewMessageId: message.id },
    });
    return { ok: true, record: updated };
  } catch (error) {
    if (reviewMessageId) {
      try {
        await review.channel.messages.delete(reviewMessageId);
      } catch (cleanupError) {
        logger.error("Could not remove a scam review card after its database save failed.", {
          error: cleanupError,
          reportId: record.id,
          reviewMessageId,
        });
      }
    }
    try {
      await prisma.scamRecord.delete({ where: { id: record.id } });
    } catch (cleanupError) {
      logger.error("Could not clean up an undelivered scam report.", {
        error: cleanupError,
        reportId: record.id,
        guildId: input.guild.id,
      });
    }
    throw error;
  }
}

async function hasScamReviewAccess(
  guild: Guild,
  reviewerId: string,
): Promise<boolean> {
  const member = await guild.members.fetch(reviewerId);
  if (
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    member.permissions.has(PermissionFlagsBits.ManageGuild)
  ) {
    return true;
  }
  const config = await getGuildConfig(guild.id);
  return Boolean(
    config?.moderatorRoleId &&
      member.roles.cache.has(config.moderatorRoleId),
  );
}

export type ReviewScamReportResult =
  | { ok: true; record: ScamRecord }
  | { ok: false; message: string };

export async function reviewScamReport(
  guild: Guild,
  reviewerId: string,
  recordId: string,
  status: Extract<ScamRecordStatus, "VERIFIED" | "DISMISSED">,
  sourceMessage: { messageId: string; channelId: string },
): Promise<ReviewScamReportResult> {
  if (!(await hasScamReviewAccess(guild, reviewerId))) {
    return {
      ok: false,
      message: "Only configured moderators can review scam reports.",
    };
  }
  const record = await prisma.scamRecord.findFirst({
    where: { id: recordId, guildId: guild.id },
  });
  if (!record) return { ok: false, message: "Scam report not found." };
  if (
    record.reviewMessageId !== sourceMessage.messageId ||
    record.reviewChannelId !== sourceMessage.channelId
  ) {
    return {
      ok: false,
      message: "This review control does not match the stored report card.",
    };
  }
  if (record.status !== "PENDING") {
    return {
      ok: false,
      message: `This report has already been ${record.status.toLowerCase()}.`,
    };
  }
  const changed = await prisma.scamRecord.updateMany({
    where: { id: record.id, guildId: guild.id, status: "PENDING" },
    data: { status, reviewedById: reviewerId, reviewedAt: new Date() },
  });
  if (changed.count !== 1) {
    return {
      ok: false,
      message: "Another moderator has already reviewed this report.",
    };
  }
  const updated = await prisma.scamRecord.findUnique({ where: { id: record.id } });
  if (!updated) throw new Error(`Scam report ${record.id} disappeared during review.`);
  return { ok: true, record: updated };
}

export async function updateScamReviewCard(
  record: ScamRecord,
  interactionMessageId: string,
  interactionChannelId: string,
  edit: (payload: {
    embeds: EmbedBuilder[];
    components: ActionRowBuilder<ButtonBuilder>[];
    allowedMentions: { parse: [] };
  }) => Promise<unknown>,
): Promise<string | null> {
  if (
    !record.reviewMessageId ||
    record.reviewMessageId !== interactionMessageId ||
    !record.reviewChannelId ||
    record.reviewChannelId !== interactionChannelId
  ) {
    return "This review control does not match the stored report card.";
  }
  try {
    await edit({
      embeds: [buildScamReviewEmbed(record)],
      components: buildScamReviewButtons(record),
      allowedMentions: { parse: [] },
    });
    return null;
  } catch (error) {
    logger.error("Scam report status was saved but the review card could not be updated.", {
      error,
      reportId: record.id,
      guildId: record.guildId,
    });
    return "The review status was saved, but the review card could not be updated.";
  }
}

