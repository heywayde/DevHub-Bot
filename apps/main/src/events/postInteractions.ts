import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Events,
  MessageFlags,
} from "discord.js";
import {
  DiscordAPIError,
  RESTJSONErrorCodes,
  type ButtonInteraction,
  type Interaction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import {
  createEmbed,
  createLogger,
  prisma,
  requireEnv,
  type BotEventModule,
} from "@devhub/shared";
import { applicationRoleTracks } from "../config/applications.js";
import {
  hiringRoleOptions,
  postApproverRoleIds,
  postPaymentAgreements,
  postPaymentMethods,
  postRepostCooldownMs,
  postReviewChannelId,
} from "../config/posting.js";
import {
  buildListingComponents,
  formatCooldown,
} from "../utils/marketplace.js";
import {
  createPostForApproval,
  getPostDestinationChannel,
} from "../utils/post-approval.js";
import {
  buildPostIntro,
  buildDeleteConfirmation,
  buildPaymentAgreementPrompt,
  buildPaymentAmountsModal,
  buildPaymentMethodsPrompt,
  buildPostDetailsModal,
  buildPostEmbed,
  buildPostListMenu,
  buildPostPreview,
  buildRepostCategoryPrompt,
  buildRepostPreview,
  buildReferencesModal,
  buildReferencesPrompt,
  buildRolePrompt,
  buildSectionPrompt,
  finishPostSession,
  getForHireRoles,
  getPostCategory,
  getPostSession,
  getSectionForPost,
  isPostSectionKey,
  parseReferenceLinks,
  findRoleLabel,
  type PostSession,
} from "../utils/posting.js";

const logger = createLogger("MARKETPLACE");

function isSessionInteraction(interaction: Interaction): interaction is
  | ButtonInteraction
  | StringSelectMenuInteraction
  | ModalSubmitInteraction {
  return (
    interaction.isButton() ||
    interaction.isStringSelectMenu() ||
    interaction.isModalSubmit()
  );
}

function sessionIdFrom(customId: string): string | null {
  return customId.split(":")[2] ?? null;
}

async function resolveSession(
  interaction: Interaction,
  customId: string,
): Promise<PostSession | null> {
  const sessionId = sessionIdFrom(customId);
  if (!sessionId) return null;
  const result = getPostSession(sessionId, interaction.user.id);
  if (result.ok) return result.session;
  const message =
    result.reason === "wrong_user"
      ? "This posting session belongs to someone else."
      : "This posting session expired. Run `/post` to start again.";
  if (isSessionInteraction(interaction) && !interaction.deferred && !interaction.replied) {
    await interaction.reply({ content: message });
  }
  return null;
}

async function getSessionGuild(session: PostSession, interaction: Interaction) {
  const guild =
    interaction.client.guilds.cache.get(session.guildId) ??
    (await interaction.client.guilds.fetch(session.guildId));
  return guild;
}

async function fetchAuthorPosts(session: PostSession) {
  return prisma.marketplacePost.findMany({
    where: { guildId: session.guildId, authorId: session.userId },
    orderBy: { updatedAt: "desc" },
    take: 25,
  });
}

async function handleManagementButton(
  interaction: ButtonInteraction,
  action: "repost" | "delete",
  session: PostSession,
): Promise<void> {
  if (action === "repost") {
    session.section = null;
    session.selectedPostId = null;
    await interaction.update(buildRepostCategoryPrompt(session.id));
    return;
  }
  await interaction.deferUpdate();
  const posts = await fetchAuthorPosts(session);
  await interaction.message.edit(buildPostListMenu(session.id, action, posts));
}

async function handleCreateButton(
  interaction: ButtonInteraction,
  session: PostSession,
): Promise<void> {
  session.section = null;
  session.roleCategory = null;
  session.title = "";
  session.description = "";
  session.paymentMethods = [];
  session.paymentAmounts = "";
  session.paymentAgreement = "";
  session.referenceUrls = [];
  session.referenceNames = [];
  await interaction.update(buildSectionPrompt(session.id));
}

async function handleSectionSelection(
  interaction: StringSelectMenuInteraction,
  session: PostSession,
): Promise<void> {
  const sectionKey = interaction.values[0];
  if (!sectionKey || !isPostSectionKey(sectionKey)) {
    await interaction.reply({ content: "That Marketplace section is not valid." });
    return;
  }
  session.section = sectionKey;
  session.roleCategory = null;
  const section = getSectionForPost(sectionKey);
  if (!section) throw new Error(`Unknown Marketplace section: ${sectionKey}`);

  if (sectionKey === "looking_for_devs") {
    await interaction.update(
      buildRolePrompt(
        session.id,
        hiringRoleOptions.map((role) => ({
          value: role.value,
          label: role.label,
        })),
        "hiring",
      ),
    );
    return;
  }

  if (sectionKey === "for_hire") {
    await interaction.deferUpdate();
    const guild = await getSessionGuild(session, interaction);
    const member = await guild.members.fetch(session.userId);
    const roles = getForHireRoles(new Set(member.roles.cache.keys()));
    if (roles.length === 0) {
      await interaction.message.edit({
        embeds: [
          createEmbed("danger")
            .setAuthor({ name: "DEVHUB  /  MARKETPLACE" })
            .setTitle("No eligible roles found")
            .setDescription(
              "You need an application role assigned in the DevHub support server before you can create a For Hire post.",
            ),
        ],
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId(`post:sections:${session.id}`)
              .setLabel("Back to sections")
              .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
              .setCustomId(`post:cancel:${session.id}`)
              .setLabel("Cancel")
              .setStyle(ButtonStyle.Danger),
          ),
        ],
      });
      return;
    }
    await interaction.message.edit(buildRolePrompt(session.id, roles, "for_hire"));
    return;
  }

  await interaction.showModal(buildPostDetailsModal(session.id));
}

async function handleRoleSelection(
  interaction: StringSelectMenuInteraction,
  session: PostSession,
): Promise<void> {
  const value = interaction.values[0];
  if (!value || !session.section) {
    await interaction.reply({ content: "Choose a Marketplace section first." });
    return;
  }
  const category = getPostCategory(session.section);
  const label = findRoleLabel(value, category);
  if (!label) {
    await interaction.reply({ content: "That role category is no longer available." });
    return;
  }
  if (
    category === "FOR_HIRE" &&
    !applicationRoleTracks.some((track) => track.key === value)
  ) {
    await interaction.reply({ content: "That role category is not configured." });
    return;
  }
  session.roleCategory = label;
  await interaction.showModal(buildPostDetailsModal(session.id));
}

async function handleDetailsSubmit(
  interaction: ModalSubmitInteraction,
  session: PostSession,
): Promise<void> {
  const title = interaction.fields.getTextInputValue("title").trim();
  const description = interaction.fields.getTextInputValue("description").trim();
  if (title.length === 0 || title.length >= 64) {
    await interaction.reply({
      content: "The title must contain between 1 and 63 characters.",
    });
    return;
  }
  if (description.length < 200) {
    await interaction.reply({
      content: "Please write a description with at least 200 non-whitespace characters.",
    });
    return;
  }
  if (!session.section) {
    await interaction.reply({ content: "Choose a Marketplace section first." });
    return;
  }

  session.title = title;
  session.description = description;
  await interaction.deferReply();
  await interaction.editReply(buildPaymentMethodsPrompt(session.id));
}

async function handlePaymentMethodsSelection(
  interaction: StringSelectMenuInteraction,
  session: PostSession,
): Promise<void> {
  const selected = interaction.values;
  if (
    selected.length < 1 ||
    selected.length > 4 ||
    selected.some((value) =>
      !postPaymentMethods.some((method) => method.value === value),
    )
  ) {
    await interaction.reply({
      content: "Select between one and four valid payment methods.",
    });
    return;
  }
  session.paymentMethods = selected;
  await interaction.showModal(
    buildPaymentAmountsModal(session.id, selected),
  );
}

async function handleAmountsSubmit(
  interaction: ModalSubmitInteraction,
  session: PostSession,
): Promise<void> {
  if (session.paymentMethods.length === 0) {
    await interaction.reply({ content: "Choose payment methods first." });
    return;
  }
  const amounts = session.paymentMethods.map((value, index) => {
    const method = postPaymentMethods.find((item) => item.value === value);
    const amount = interaction.fields
      .getTextInputValue(`amount_${index}`)
      .trim();
    return `${method?.label ?? value}: ${amount}`;
  });
  if (amounts.some((amount) => amount.endsWith(": "))) {
    await interaction.reply({
      content: "Enter an amount or rate for every selected payment method.",
    });
    return;
  }
  session.paymentAmounts = amounts.join("\n");
  await interaction.deferReply();
  await interaction.editReply(buildPaymentAgreementPrompt(session.id));
}

async function handleAgreementSelection(
  interaction: StringSelectMenuInteraction,
  session: PostSession,
): Promise<void> {
  const selected = interaction.values[0];
  if (
    !selected ||
    !postPaymentAgreements.some((agreement) => agreement.value === selected)
  ) {
    await interaction.reply({ content: "Choose a valid payment agreement." });
    return;
  }
  session.paymentAgreement = selected;
  await interaction.update(buildReferencesPrompt(session.id));
}

async function handleReferencesSubmit(
  interaction: ModalSubmitInteraction,
  session: PostSession,
): Promise<void> {
  const links = parseReferenceLinks(
    interaction.fields.getTextInputValue("links") ?? "",
  );
  if (!links) {
    await interaction.reply({
      content: "Each reference must be a valid HTTP or HTTPS URL no longer than 1,000 characters.",
    });
    return;
  }
  const uploadedFiles = interaction.fields.getUploadedFiles("files", false);
  const files = uploadedFiles ? [...uploadedFiles.values()] : [];
  if (files.some((file) => !file.contentType?.startsWith("image/"))) {
    await interaction.reply({
      content: "Reference uploads must be images. Add other reference material as an HTTP/HTTPS link.",
    });
    return;
  }
  const references = [
    ...links.map((url, index) => ({ name: `Link ${index + 1}`, url })),
    ...files.map((file) => ({ name: file.name, url: file.url })),
  ].filter(
    (reference, index, values) =>
      values.findIndex((candidate) => candidate.url === reference.url) === index,
  );
  if (references.length > 10) {
    await interaction.reply({
      content: "Please include no more than 10 references.",
    });
    return;
  }
  if (references.some((reference) => reference.url.length > 1000)) {
    await interaction.reply({
      content: "One uploaded file has a URL too long to display. Please add it as a regular link instead.",
    });
    return;
  }

  session.referenceUrls = references.map((reference) => reference.url);
  session.referenceNames = references.map((reference) => reference.name);
  await interaction.deferReply();
  await interaction.editReply(buildPostPreview(session, session.userId));
}

async function submitPost(
  interaction: ButtonInteraction,
  session: PostSession,
): Promise<void> {
  if (
    !session.section ||
    !session.title ||
    session.description.length < 200 ||
    session.paymentMethods.length === 0 ||
    !session.paymentAmounts ||
    !session.paymentAgreement
  ) {
    await interaction.reply({
      content: "This post is missing required information. Please start a new post.",
    });
    return;
  }
  await interaction.deferUpdate();
  const guild = await getSessionGuild(session, interaction);
  const { post, reviewChannel } = await createPostForApproval(guild, {
      guildId: session.guildId,
      authorId: session.userId,
      category: getPostCategory(session.section),
      roleCategory: session.roleCategory,
      title: session.title,
      budget: session.paymentAmounts,
      paymentTerms:
        postPaymentAgreements.find(
          (agreement) => agreement.value === session.paymentAgreement,
        )?.label ?? session.paymentAgreement,
      description: session.description,
      paymentMethods: session.paymentMethods.map(
        (value) =>
          postPaymentMethods.find((method) => method.value === value)?.label ??
          value,
      ),
      referenceUrls: session.referenceUrls,
      referenceNames: session.referenceNames,
  });

  finishPostSession(session.id);
  await interaction.message.edit({
    embeds: [
      {
        color: 0x57f287,
        author: { name: "DEVHUB  /  MARKETPLACE" },
        title: "Post submitted for approval",
        description: `Your post **${post.title}** was sent to the review team. You will be notified after it has been reviewed.`,
        fields: [
          { name: "Post ID", value: `\`${post.id}\``, inline: true },
          { name: "Review channel", value: `<#${reviewChannel.id}>`, inline: true },
        ],
      },
    ],
    components: [],
    allowedMentions: { parse: [] },
  });
}

async function handleRepostSelection(
  interaction: StringSelectMenuInteraction,
  session: PostSession,
): Promise<void> {
  const postId = interaction.values[0];
  if (!postId || !session.section) {
    await interaction.reply({ content: "Choose a post to repost." });
    return;
  }
  await interaction.deferUpdate();
  const post = await prisma.marketplacePost.findFirst({
    where: {
      id: postId,
      guildId: session.guildId,
      authorId: session.userId,
      category: getPostCategory(session.section),
      status: "OPEN",
    },
  });
  if (!post) {
    await interaction.message.edit({
      content: "That post was not found or no longer belongs to you.",
      embeds: [],
      components: [],
    });
    return;
  }
  session.selectedPostId = post.id;
  await interaction.message.edit(buildRepostPreview(session.id, post));
}

async function handleRepostCategorySelection(
  interaction: StringSelectMenuInteraction,
  session: PostSession,
): Promise<void> {
  const sectionKey = interaction.values[0];
  if (!sectionKey || !isPostSectionKey(sectionKey)) {
    await interaction.reply({ content: "Choose a valid post section." });
    return;
  }
  session.section = sectionKey;
  session.selectedPostId = null;
  await interaction.deferUpdate();
  const posts = await prisma.marketplacePost.findMany({
    where: {
      guildId: session.guildId,
      authorId: session.userId,
      category: getPostCategory(sectionKey),
      status: "OPEN",
    },
    orderBy: { updatedAt: "desc" },
    take: 25,
  });
  await interaction.message.edit(buildPostListMenu(session.id, "repost", posts));
}

async function handleRepostConfirm(
  interaction: ButtonInteraction,
  session: PostSession,
  postId: string,
): Promise<void> {
  await interaction.deferUpdate();
  if (session.selectedPostId !== postId) {
    await interaction.message.edit({
      content: "Select an approved post before reposting.",
      embeds: [],
      components: [],
    });
    return;
  }
  const post = await prisma.marketplacePost.findFirst({
    where: {
      id: postId,
      guildId: session.guildId,
      authorId: session.userId,
      status: "OPEN",
    },
  });
  if (!post) {
    await interaction.message.edit({
      content: "This post is no longer approved and cannot be reposted.",
      embeds: [],
      components: [],
    });
    return;
  }
  const now = new Date();
  const remainingMs = postRepostCooldownMs - (now.getTime() - post.lastBumpedAt.getTime());
  if (remainingMs > 0) {
    await interaction.message.edit(buildRepostPreview(session.id, post));
    return;
  }

  const guild = await getSessionGuild(session, interaction);
  const channel = await getPostDestinationChannel(guild, post.category);
  const claimed = await prisma.marketplacePost.updateMany({
    where: {
      id: post.id,
      guildId: session.guildId,
      authorId: session.userId,
      status: "OPEN",
      lastBumpedAt: { lte: new Date(now.getTime() - postRepostCooldownMs) },
    },
    data: { lastBumpedAt: now },
  });
  if (claimed.count !== 1) {
    const latest = await prisma.marketplacePost.findFirst({
      where: { id: post.id, guildId: session.guildId, authorId: session.userId },
      select: { lastBumpedAt: true, status: true },
    });
    if (!latest || latest.status !== "OPEN") {
      await interaction.message.edit({
        content: "This post is no longer approved and cannot be reposted.",
        embeds: [],
        components: [],
      });
      return;
    }
    await interaction.message.edit(
      buildRepostPreview(session.id, { ...post, lastBumpedAt: latest.lastBumpedAt }),
    );
    return;
  }

  const restoreCooldown = async (): Promise<void> => {
    await prisma.marketplacePost.updateMany({
      where: { id: post.id, status: "OPEN", lastBumpedAt: now },
      data: { lastBumpedAt: post.lastBumpedAt },
    });
  };
  let newMessage: Awaited<ReturnType<typeof channel.send>> | undefined;
  try {
    newMessage = await channel.send({
      embeds: [buildPostEmbed({ ...post, lastBumpedAt: now })],
      components: buildListingComponents({ ...post, lastBumpedAt: now }),
      allowedMentions: { parse: [] },
    });
    const updated = await prisma.marketplacePost.updateMany({
      where: { id: post.id, status: "OPEN", lastBumpedAt: now },
      data: {
        channelId: channel.id,
        messageId: newMessage.id,
      },
    });
    if (updated.count !== 1) {
      throw new Error("Post changed while the repost was being published.");
    }
  } catch (error) {
    if (newMessage) {
      try {
        await newMessage.delete();
      } catch (cleanupError) {
        logger.error("Could not remove an untracked Marketplace repost.", {
          error: cleanupError,
          postId: post.id,
          messageId: newMessage.id,
        });
      }
    }
    try {
      await restoreCooldown();
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        "Repost publication failed and its cooldown could not be restored.",
      );
    }
    throw error;
  }

  if (post.messageId) {
    try {
      const oldChannel = await guild.channels.fetch(post.channelId);
      if (oldChannel?.isTextBased() && "messages" in oldChannel) {
        await oldChannel.messages.delete(post.messageId);
      }
    } catch (error) {
      if (
        !(error instanceof DiscordAPIError) ||
        error.code !== RESTJSONErrorCodes.UnknownMessage
      ) {
        logger.warn("Reposted Marketplace post, but could not remove its prior message.", {
          error,
          postId: post.id,
          previousMessageId: post.messageId,
        });
      }
    }
  }
  finishPostSession(session.id);
  await interaction.message.edit({
    embeds: [
      createEmbed("success")
        .setAuthor({ name: "DEVHUB  /  MARKETPLACE" })
        .setTitle("Post reposted")
        .setDescription(`**${post.title}** has been reposted in <#${channel.id}>.`)
        .addFields({
          name: "Next repost",
          value: `Available in ${formatCooldown(postRepostCooldownMs)}.`,
          inline: true,
        })
        .setFooter({ text: `Post ID: ${post.id}` }),
    ],
    components: [],
    allowedMentions: { parse: [] },
  });
}

async function handleDeleteSelection(
  interaction: StringSelectMenuInteraction,
  session: PostSession,
): Promise<void> {
  const postId = interaction.values[0];
  if (!postId) {
    await interaction.reply({ content: "Choose a post to delete." });
    return;
  }
  await interaction.deferUpdate();
  const post = await prisma.marketplacePost.findFirst({
    where: {
      id: postId,
      guildId: session.guildId,
      authorId: session.userId,
    },
  });
  if (!post) {
    await interaction.message.edit({
      content: "That post was not found or no longer belongs to you.",
      embeds: [],
      components: [],
    });
    return;
  }
  session.selectedPostId = post.id;
  await interaction.message.edit(buildDeleteConfirmation(session.id, post));
}

async function handleDeleteConfirm(
  interaction: ButtonInteraction,
  session: PostSession,
  postId: string,
): Promise<void> {
  await interaction.deferUpdate();
  const post = await prisma.marketplacePost.findFirst({
    where: {
      id: postId,
      guildId: session.guildId,
      authorId: session.userId,
    },
  });
  if (!post || session.selectedPostId !== post.id) {
    await interaction.message.edit({
      content: "That post is no longer available to delete.",
      embeds: [],
      components: [],
    });
    return;
  }
  await prisma.marketplacePost.delete({ where: { id: post.id } });
  let messageRemoved = true;
  const guild = await getSessionGuild(session, interaction);
  const messagesToRemove = [
    { channelId: post.channelId, messageId: post.messageId },
    { channelId: post.reviewChannelId, messageId: post.reviewMessageId },
  ].filter(
    (message): message is { channelId: string; messageId: string } =>
      Boolean(message.channelId && message.messageId),
  );
  for (const { channelId, messageId } of messagesToRemove) {
    try {
      const channel = await guild.channels.fetch(channelId);
      if (channel?.isTextBased() && "messages" in channel) {
        await channel.messages.delete(messageId);
      } else {
        messageRemoved = false;
      }
    } catch (error) {
      messageRemoved = false;
      logger.warn("Deleted Marketplace post record, but could not remove a Discord message.", {
        error,
        postId: post.id,
        channelId,
        messageId,
      });
    }
  }
  await interaction.message.edit({
    embeds: [
      {
        color: messageRemoved ? 0x57f287 : 0xfee75c,
        title: messageRemoved ? "Post deleted" : "Post record deleted",
        description: messageRemoved
          ? `**${post.title}** has been deleted.`
          : `The record for **${post.title}** was deleted, but its Discord message could not be removed. Please notify the staff team.`,
      },
    ],
    components: [],
    allowedMentions: { parse: [] },
  });
  finishPostSession(session.id);
}

async function notifyPostAuthor(
  interaction: ButtonInteraction,
  authorId: string,
  embed: ReturnType<typeof createEmbed>,
  postId: string,
): Promise<void> {
  try {
    const author = await interaction.client.users.fetch(authorId);
    await author.send({ embeds: [embed] });
  } catch (error) {
    logger.warn("Could not DM the author about a post review decision.", {
      error,
      authorId,
      postId,
    });
  }
}

async function handlePostReviewButton(
  interaction: ButtonInteraction,
): Promise<void> {
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({
      content: "Posts can only be reviewed in the configured server.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (
    interaction.guildId !== requireEnv("SUPPORT_GUILD_ID") ||
    interaction.channelId !== postReviewChannelId
  ) {
    await interaction.reply({
      content: "This post review action is not available here.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const [, action, postId] = interaction.customId.split(":");
  if (!postId || (action !== "approve" && action !== "reject")) {
    await interaction.reply({
      content: "This post review action is invalid.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const reviewer = await interaction.guild.members.fetch(interaction.user.id);
  if (!postApproverRoleIds.some((roleId) => reviewer.roles.cache.has(roleId))) {
    await interaction.editReply({
      content: "You do not have a configured post approver role.",
    });
    return;
  }

  const post = await prisma.marketplacePost.findFirst({
    where: {
      id: postId,
      guildId: interaction.guildId,
      status: "PENDING",
      reviewChannelId: interaction.channelId,
      reviewMessageId: interaction.message.id,
    },
  });
  if (!post) {
    await interaction.editReply({
      content: "This post is no longer awaiting review or this is not its approval card.",
    });
    return;
  }

  const reviewedAt = new Date();
  if (action === "reject") {
    const changed = await prisma.marketplacePost.updateMany({
      where: {
        id: post.id,
        guildId: interaction.guildId,
        status: "PENDING",
        reviewMessageId: interaction.message.id,
      },
      data: {
        status: "REJECTED",
        reviewedById: interaction.user.id,
        reviewedAt,
      },
    });
    if (changed.count !== 1) {
      await interaction.editReply({
        content: "Another reviewer already handled this post.",
      });
      return;
    }
    try {
      await interaction.message.edit({
        embeds: [
          createEmbed("danger")
            .setAuthor({ name: "DEVHUB  /  POST REVIEW" })
            .setTitle("Post rejected")
            .setDescription(`**${post.title}** was rejected by <@${interaction.user.id}>.`)
            .addFields(
              { name: "Author", value: `<@${post.authorId}>`, inline: true },
              { name: "Post ID", value: `\`${post.id}\``, inline: true },
            )
            .setTimestamp(reviewedAt),
        ],
        components: [],
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      logger.error("Post was rejected, but its approval card could not be updated.", {
        error,
        postId: post.id,
        reviewMessageId: interaction.message.id,
      });
    }
    await notifyPostAuthor(
      interaction,
      post.authorId,
      createEmbed("danger")
        .setAuthor({ name: "DEVHUB  /  MARKETPLACE" })
        .setTitle("Post not approved")
        .setDescription(
          `Your post **${post.title}** was not approved. You can create a revised post with \`/post\`.`,
        )
        .setFooter({ text: `Post ID: ${post.id}` }),
      post.id,
    );
    await interaction.editReply({ content: `Post \`${post.id}\` was rejected.` });
    return;
  }

  const channel = await getPostDestinationChannel(interaction.guild, post.category);
  const approvedPost = {
    ...post,
    status: "OPEN" as const,
    lastBumpedAt: reviewedAt,
  };
  const publishedMessage = await channel.send({
    embeds: [buildPostEmbed(approvedPost)],
    components: buildListingComponents(approvedPost),
    allowedMentions: { parse: [] },
  });
  let changedCount: number;
  try {
    const changed = await prisma.marketplacePost.updateMany({
      where: {
        id: post.id,
        guildId: interaction.guildId,
        status: "PENDING",
        reviewMessageId: interaction.message.id,
      },
      data: {
        status: "OPEN",
        reviewedById: interaction.user.id,
        reviewedAt,
        lastBumpedAt: reviewedAt,
        channelId: channel.id,
        messageId: publishedMessage.id,
      },
    });
    changedCount = changed.count;
  } catch (error) {
    try {
      await publishedMessage.delete();
    } catch (cleanupError) {
      logger.error("Could not remove a post publication after database approval failed.", {
        error: cleanupError,
        postId: post.id,
        messageId: publishedMessage.id,
      });
    }
    throw error;
  }
  if (changedCount !== 1) {
    try {
      await publishedMessage.delete();
    } catch (error) {
      logger.error("Could not remove a duplicate publication after a review race.", {
        error,
        postId: post.id,
        messageId: publishedMessage.id,
      });
    }
    await interaction.editReply({
      content: "Another reviewer already handled this post; no duplicate publication was kept.",
    });
    return;
  }

  try {
    await interaction.message.edit({
      embeds: [
        createEmbed("success")
          .setAuthor({ name: "DEVHUB  /  POST REVIEW" })
          .setTitle("Post approved")
          .setDescription(`**${post.title}** is now live in <#${channel.id}>.`)
          .addFields(
            { name: "Author", value: `<@${post.authorId}>`, inline: true },
            { name: "Approved by", value: `<@${interaction.user.id}>`, inline: true },
            { name: "Post ID", value: `\`${post.id}\``, inline: true },
          )
          .setTimestamp(reviewedAt),
      ],
      components: [],
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    logger.error("Post was approved, but its approval card could not be updated.", {
      error,
      postId: post.id,
      reviewMessageId: interaction.message.id,
    });
  }
  await notifyPostAuthor(
    interaction,
    post.authorId,
    createEmbed("success")
      .setAuthor({ name: "DEVHUB  /  MARKETPLACE" })
      .setTitle("Post approved")
      .setDescription(`Your post **${post.title}** is now live in <#${channel.id}>.`)
      .setFooter({ text: `Post ID: ${post.id}` }),
    post.id,
  );
  await interaction.editReply({
    content: `Post \`${post.id}\` approved and published in <#${channel.id}>.`,
  });
}

async function handleButton(interaction: ButtonInteraction): Promise<void> {
  const [, action, ...parts] = interaction.customId.split(":");
  const sessionId = parts[0];
  if (!sessionId) {
    await interaction.reply({ content: "This Marketplace action is invalid." });
    return;
  }
  const session = await resolveSession(interaction, interaction.customId);
  if (!session) return;

  switch (action) {
    case "create":
      await handleCreateButton(interaction, session);
      return;
    case "repost":
    case "delete":
      await handleManagementButton(interaction, action, session);
      return;
    case "repost-confirm": {
      const postId = parts[1];
      if (!postId) {
        await interaction.reply({ content: "This repost action is invalid." });
        return;
      }
      await handleRepostConfirm(interaction, session, postId);
      return;
    }
    case "repost-category-back":
      session.selectedPostId = null;
      await interaction.update(buildRepostCategoryPrompt(session.id));
      return;
    case "references-open":
      await interaction.showModal(buildReferencesModal(session.id));
      return;
    case "references-skip":
      session.referenceUrls = [];
      session.referenceNames = [];
      await interaction.update(buildPostPreview(session, session.userId));
      return;
    case "submit":
      await submitPost(interaction, session);
      return;
    case "edit":
      await interaction.showModal(buildPostDetailsModal(session.id));
      return;
    case "cancel":
      finishPostSession(session.id);
      await interaction.update({
        embeds: [
          {
            color: 0x2b2d31,
            title: "Post session cancelled",
            description: "Your unfinished post was discarded and no draft was saved.",
          },
        ],
        components: [],
      });
      return;
    case "menu":
      await interaction.update(buildPostIntro(session.id));
      return;
    case "sections":
      await interaction.update(buildSectionPrompt(session.id));
      return;
    case "delete-confirm": {
      const postId = parts[1];
      if (!postId) {
        await interaction.reply({ content: "This delete action is invalid." });
        return;
      }
      await handleDeleteConfirm(interaction, session, postId);
      return;
    }
    case "delete-back":
      await interaction.deferUpdate();
      await interaction.message.edit(
        buildPostListMenu(session.id, "delete", await fetchAuthorPosts(session)),
      );
      return;
    default:
      return;
  }
}

async function handleSelectMenu(
  interaction: StringSelectMenuInteraction,
): Promise<void> {
  const session = await resolveSession(interaction, interaction.customId);
  if (!session) return;
  const action = interaction.customId.split(":")[1];
  switch (action) {
    case "section":
      await handleSectionSelection(interaction, session);
      return;
    case "role":
      await handleRoleSelection(interaction, session);
      return;
    case "payment-methods":
      await handlePaymentMethodsSelection(interaction, session);
      return;
    case "payment-agreement":
      await handleAgreementSelection(interaction, session);
      return;
    case "repost-select":
      await handleRepostSelection(interaction, session);
      return;
    case "repost-category":
      await handleRepostCategorySelection(interaction, session);
      return;
    case "delete-select":
      await handleDeleteSelection(interaction, session);
      return;
    default:
      return;
  }
}

async function handleModalSubmit(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  const session = await resolveSession(interaction, interaction.customId);
  if (!session) return;
  const action = interaction.customId.split(":")[1];
  switch (action) {
    case "details-submit":
      await handleDetailsSubmit(interaction, session);
      return;
    case "amounts-submit":
      await handleAmountsSubmit(interaction, session);
      return;
    case "references-submit":
      await handleReferencesSubmit(interaction, session);
      return;
    default:
      return;
  }
}

async function notifyInteractionFailure(interaction: Interaction): Promise<void> {
  if (!isSessionInteraction(interaction)) return;
  const content = "Marketplace could not complete that action. Please try again.";
  try {
    if (interaction.deferred) {
      await interaction.editReply({ content });
    } else if (interaction.replied) {
      if (interaction.inGuild()) {
        await interaction.followUp({
          content,
          flags: MessageFlags.Ephemeral,
        });
      } else {
        await interaction.followUp({ content });
      }
    } else {
      if (interaction.inGuild()) {
        await interaction.reply({
          content,
          flags: MessageFlags.Ephemeral,
        });
      } else {
        await interaction.reply({ content });
      }
    }
  } catch (replyError) {
    logger.error("Could not notify the user about a Marketplace interaction failure.", {
      error: replyError,
      userId: interaction.user.id,
      customId: interaction.customId,
    });
  }
}

export const event: BotEventModule = {
  register(client): void {
    client.on(Events.InteractionCreate, async (interaction) => {
      if (
        !interaction.isButton() &&
        !interaction.isStringSelectMenu() &&
        !interaction.isModalSubmit()
      ) {
        return;
      }
      if (
        !interaction.customId.startsWith("post:") &&
        !interaction.customId.startsWith("post-review:")
      ) {
        return;
      }
      try {
        if (
          interaction.isButton() &&
          interaction.customId.startsWith("post-review:")
        ) {
          await handlePostReviewButton(interaction);
          return;
        }
        if (interaction.inGuild()) {
          if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
            await interaction.reply({
              content: "Continue the `/post` flow in your DMs.",
              flags: MessageFlags.Ephemeral,
            });
          }
          return;
        }
        if (interaction.isButton()) {
          await handleButton(interaction);
        } else if (interaction.isStringSelectMenu()) {
          await handleSelectMenu(interaction);
        } else if (interaction.isModalSubmit()) {
          await handleModalSubmit(interaction);
        }
      } catch (error) {
        logger.error("Marketplace post interaction failed.", {
          error,
          userId: interaction.user.id,
          guildId: interaction.guildId,
          customId: interaction.customId,
        });
        await notifyInteractionFailure(interaction);
      }
    });
  },
};
