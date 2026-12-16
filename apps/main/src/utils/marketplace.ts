import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  DiscordAPIError,
  MessageFlags,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
} from "discord.js";
import {
  createEmbed,
  getGuildConfig,
  prisma,
} from "@devhub/shared";
import type {
  MarketplaceCategory,
  MarketplacePost,
  MarketplacePostStatus,
} from "@prisma/client";
import { postRepostCooldownMs } from "../config/posting.js";
import { buildPostEmbed } from "./posting.js";

export type ListingCategory = "hiring" | "for_hire" | "asset";
export type ListingStatus = Extract<MarketplacePostStatus, "FILLED" | "CLOSED">;

const categoryMap: Record<ListingCategory, MarketplaceCategory> = {
  hiring: "HIRING",
  for_hire: "FOR_HIRE",
  asset: "ASSET",
};

const categoryLabels: Record<MarketplaceCategory, string> = {
  HIRING: "Hiring",
  FOR_HIRE: "For Hire",
  ASSET: "Asset",
  ROBLOX_ADVERTISING: "Roblox Advertising",
  INVESTMENT: "Looking for Investment",
};

const listingCooldownMs = postRepostCooldownMs;

export function toMarketplaceCategory(value: string): MarketplaceCategory | null {
  switch (value) {
    case "hiring":
      return categoryMap.hiring;
    case "for_hire":
      return categoryMap.for_hire;
    case "asset":
      return categoryMap.asset;
    default:
      return null;
  }
}

export async function getListingChannel(
  guild: Guild,
  category: MarketplaceCategory,
) {
  const config = await getGuildConfig(guild.id);
  const categoryChannelId =
    category === "HIRING"
      ? config?.marketplaceHiringChannelId
      : category === "FOR_HIRE"
        ? config?.marketplaceForHireChannelId
        : category === "ASSET"
          ? config?.marketplaceAssetChannelId
          : null;
  const channelId = categoryChannelId ?? config?.marketplaceChannelId;
  if (!channelId) return null;

  const channel = await guild.channels.fetch(channelId);
  if (
    !channel ||
    (channel.type !== ChannelType.GuildText &&
      channel.type !== ChannelType.GuildAnnouncement) ||
    !channel.isSendable()
  ) {
    return null;
  }
  return channel;
}

export function buildListingEmbed(post: MarketplacePost) {
  if (post.paymentMethods.length > 0) return buildPostEmbed(post);
  const statusLabel =
    post.status === "PENDING"
      ? "Pending Approval"
      : post.status === "OPEN"
        ? "Open"
        : post.status === "FILLED"
          ? "Filled"
          : post.status === "REJECTED"
            ? "Not approved"
            : "Closed";
  const embed = createEmbed(
    post.status === "PENDING"
      ? "warning"
      : post.status === "OPEN"
        ? "primary"
        : "neutral",
    {
      title: post.title,
      description: post.description,
      fields: [
        { name: "Category", value: categoryLabels[post.category], inline: true },
        { name: "Budget / Rate", value: post.budget, inline: true },
        { name: "Payment terms", value: post.paymentTerms, inline: true },
        { name: "Status", value: statusLabel, inline: true },
        { name: "Posted by", value: `<@${post.authorId}>`, inline: true },
      ],
      footer: {
        text: `Listing ID: ${post.id} • Last bumped`,
      },
    },
  );
  embed.setTimestamp(post.lastBumpedAt);
  return embed;
}

export function buildListingComponents(
  post: MarketplacePost,
): ActionRowBuilder<ButtonBuilder>[] {
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`marketplace:bump:${post.id}`)
      .setLabel("Bump")
      .setStyle(ButtonStyle.Primary)
      .setDisabled(post.status !== "OPEN"),
    new ButtonBuilder()
      .setCustomId(`marketplace:close:${post.id}`)
      .setLabel("Mark Filled / Closed")
      .setStyle(ButtonStyle.Success)
      .setDisabled(post.status !== "OPEN"),
    new ButtonBuilder()
      .setCustomId(`marketplace:report:${post.id}`)
      .setLabel("Report")
      .setStyle(ButtonStyle.Danger),
  );
  return [row];
}

async function hasMarketplaceStaffAccess(
  guild: Guild,
  userId: string,
): Promise<boolean> {
  let member;
  try {
    member = await guild.members.fetch(userId);
  } catch (error) {
    if (
      error instanceof DiscordAPIError &&
      error.code === RESTJSONErrorCodes.UnknownMember
    ) {
      return false;
    }
    throw error;
  }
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

async function canManageListing(
  guild: Guild,
  userId: string,
  post: MarketplacePost,
): Promise<boolean> {
  return (
    post.authorId === userId ||
    (await hasMarketplaceStaffAccess(guild, userId))
  );
}

async function fetchListingMessage(guild: Guild, post: MarketplacePost) {
  if (!post.messageId) return null;
  const channel = await guild.channels.fetch(post.channelId);
  if (
    !channel ||
    (channel.type !== ChannelType.GuildText &&
      channel.type !== ChannelType.GuildAnnouncement) ||
    !channel.isSendable()
  ) {
    return null;
  }
  let message;
  try {
    message = await channel.messages.fetch(post.messageId);
  } catch (error) {
    if (
      error instanceof DiscordAPIError &&
      error.code === RESTJSONErrorCodes.UnknownMessage
    ) {
      return null;
    }
    throw error;
  }
  return { channel, message };
}

function getCooldownRemaining(lastBumpedAt: Date, now: Date): number {
  return Math.max(
    0,
    listingCooldownMs - (now.getTime() - lastBumpedAt.getTime()),
  );
}

export function formatCooldown(remainingMs: number): string {
  const totalMinutes = Math.ceil(remainingMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

export interface ListingActionResult {
  ok: boolean;
  message: string;
}

export async function bumpListing(
  guild: Guild,
  userId: string,
  listingId: string,
): Promise<ListingActionResult> {
  const post = await prisma.marketplacePost.findFirst({
    where: { id: listingId, guildId: guild.id },
  });
  if (!post) return { ok: false, message: "That listing was not found." };
  if (post.status !== "OPEN") {
    return { ok: false, message: "Only open listings can be bumped." };
  }
  if (!(await canManageListing(guild, userId, post))) {
    return {
      ok: false,
      message: "Only the listing author or a moderator can bump it.",
    };
  }
  const now = new Date();
  const remaining = getCooldownRemaining(post.lastBumpedAt, now);
  if (remaining > 0) {
    return {
      ok: false,
      message: `This listing is on cooldown. Try again in ${formatCooldown(remaining)}.`,
    };
  }
  const target = await fetchListingMessage(guild, post);
  if (!target) {
    return {
      ok: false,
      message: "The listing channel or message is unavailable; the listing cannot be refreshed.",
    };
  }

  const claimed = await prisma.marketplacePost.updateMany({
    where: {
      id: post.id,
      guildId: guild.id,
      status: "OPEN",
      lastBumpedAt: { lte: new Date(now.getTime() - listingCooldownMs) },
    },
    data: { lastBumpedAt: now },
  });
  if (claimed.count !== 1) {
    const latest = await prisma.marketplacePost.findUnique({
      where: { id: post.id },
      select: { lastBumpedAt: true, status: true },
    });
    if (!latest || latest.status !== "OPEN") {
      return { ok: false, message: "This listing is no longer open." };
    }
    return {
      ok: false,
      message: `This listing is on cooldown. Try again in ${formatCooldown(getCooldownRemaining(latest.lastBumpedAt, now))}.`,
    };
  }

  const bumpedPost = { ...post, lastBumpedAt: now };
  try {
    await target.message.edit({
      embeds: [buildListingEmbed(bumpedPost)],
      components: buildListingComponents(bumpedPost),
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    try {
      await prisma.marketplacePost.updateMany({
        where: { id: post.id, lastBumpedAt: now },
        data: { lastBumpedAt: post.lastBumpedAt },
      });
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        "Could not refresh the listing or restore its bump cooldown.",
      );
    }
    throw error;
  }
  return { ok: true, message: `Bumped listing \`${post.id}\`.` };
}

export async function closeListing(
  guild: Guild,
  userId: string,
  listingId: string,
  status: ListingStatus,
): Promise<ListingActionResult> {
  const post = await prisma.marketplacePost.findFirst({
    where: { id: listingId, guildId: guild.id },
  });
  if (!post) return { ok: false, message: "That listing was not found." };
  if (post.status !== "OPEN") {
    return { ok: false, message: `This listing is already ${post.status.toLowerCase()}.` };
  }
  if (!(await canManageListing(guild, userId, post))) {
    return {
      ok: false,
      message: "Only the listing author or a moderator can close it.",
    };
  }

  const target = await fetchListingMessage(guild, post);
  if (!target) {
    return {
      ok: false,
      message: "The listing channel or message is unavailable; it cannot be closed.",
    };
  }
  const changed = await prisma.marketplacePost.updateMany({
    where: { id: post.id, guildId: guild.id, status: "OPEN" },
    data: { status },
  });
  if (changed.count !== 1) {
    return {
      ok: false,
      message: "The listing was already updated by another action.",
    };
  }
  const closedPost = { ...post, status };
  try {
    await target.message.edit({
      embeds: [buildListingEmbed(closedPost)],
      components: buildListingComponents(closedPost),
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    return {
      ok: true,
      message: `Listing status was saved as ${status.toLowerCase()}, but Discord could not update the listing message: ${error instanceof Error ? error.message : "unknown Discord error"}`,
    };
  }
  return {
    ok: true,
    message: `Listing marked ${status.toLowerCase()}.`,
  };
}

export async function handleListingButton(
  interaction: ButtonInteraction,
): Promise<void> {
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({
      content: "Marketplace actions can only be used in a server.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const [, action, listingId] = interaction.customId.split(":");
  if (!action || !listingId) {
    await interaction.reply({
      content: "This listing action is invalid.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const result =
    action === "bump"
      ? await bumpListing(interaction.guild, interaction.user.id, listingId)
      : action === "close"
        ? await closeListing(
            interaction.guild,
            interaction.user.id,
            listingId,
            "FILLED",
          )
        : null;
  if (!result) {
    await interaction.editReply({ content: "This listing action is not supported." });
    return;
  }
  await interaction.editReply({ content: result.message });
}

export function isListingOwnerOrStaff(
  interaction: ChatInputCommandInteraction,
  post: MarketplacePost,
): Promise<boolean> {
  if (!interaction.guild) return Promise.resolve(false);
  return canManageListing(interaction.guild, interaction.user.id, post);
}
