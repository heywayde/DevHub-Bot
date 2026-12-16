import {
  ChannelType,
  PermissionFlagsBits,
  type Guild,
} from "discord.js";
import type { MarketplaceCategory } from "@prisma/client";
import { createLogger, prisma } from "@devhub/shared";
import { postReviewChannelId } from "../config/posting.js";
import { getListingChannel } from "./marketplace.js";
import {
  buildPostEmbed,
  buildPostReviewComponents,
} from "./posting.js";

const logger = createLogger("MARKETPLACE");

export interface NewMarketplacePost {
  guildId: string;
  authorId: string;
  category: MarketplaceCategory;
  roleCategory?: string | null;
  title: string;
  budget: string;
  paymentTerms: string;
  description: string;
  paymentMethods?: string[];
  referenceUrls?: string[];
  referenceNames?: string[];
}

export async function getPostApprovalChannel(guild: Guild) {
  const channel = await guild.channels.fetch(postReviewChannelId);
  if (
    !channel ||
    (channel.type !== ChannelType.GuildText &&
      channel.type !== ChannelType.GuildAnnouncement) ||
    !channel.isSendable()
  ) {
    throw new Error(
      `Configured post approval channel ${postReviewChannelId} is unavailable or not a text channel.`,
    );
  }
  const botMember = guild.members.me ?? (await guild.members.fetchMe());
  const permissions = channel.permissionsFor(botMember);
  if (
    !permissions?.has(PermissionFlagsBits.SendMessages) ||
    !permissions.has(PermissionFlagsBits.EmbedLinks)
  ) {
    throw new Error(
      `The bot needs Send Messages and Embed Links in post approval channel ${postReviewChannelId}.`,
    );
  }
  return channel;
}

export async function getPostDestinationChannel(
  guild: Guild,
  category: MarketplaceCategory,
) {
  const channel = await getListingChannel(guild, category);
  if (!channel) {
    throw new Error(
      `No available Marketplace channel is configured for ${category}. Configure a category or general channel with /setup channels.`,
    );
  }
  const botMember = guild.members.me ?? (await guild.members.fetchMe());
  const permissions = channel.permissionsFor(botMember);
  if (
    !permissions?.has(PermissionFlagsBits.SendMessages) ||
    !permissions.has(PermissionFlagsBits.EmbedLinks)
  ) {
    throw new Error(
      `The bot needs Send Messages and Embed Links in Marketplace channel ${channel.id}.`,
    );
  }
  return channel;
}

export async function createPostForApproval(
  guild: Guild,
  data: NewMarketplacePost,
) {
  const reviewChannel = await getPostApprovalChannel(guild);
  const submittedAt = new Date();
  const post = await prisma.marketplacePost.create({
    data: {
      ...data,
      channelId: reviewChannel.id,
      status: "PENDING",
      lastBumpedAt: submittedAt,
      reviewChannelId: reviewChannel.id,
    },
  });

  let reviewMessageId: string | null = null;
  try {
    const message = await reviewChannel.send({
      embeds: [buildPostEmbed(post)],
      components: buildPostReviewComponents(post.id),
      allowedMentions: { parse: [] },
    });
    reviewMessageId = message.id;
    const savedPost = await prisma.marketplacePost.update({
      where: { id: post.id },
      data: { reviewMessageId: message.id },
    });
    return { post: savedPost, reviewChannel };
  } catch (error) {
    if (reviewMessageId) {
      try {
        await reviewChannel.messages.delete(reviewMessageId);
      } catch (cleanupError) {
        logger.error("Could not remove a post approval card after saving failed.", {
          error: cleanupError,
          postId: post.id,
          reviewMessageId,
        });
      }
    }
    try {
      await prisma.marketplacePost.delete({ where: { id: post.id } });
    } catch (cleanupError) {
      logger.error("Could not remove a post that failed to enter the approval queue.", {
        error: cleanupError,
        postId: post.id,
      });
    }
    throw error;
  }
}
