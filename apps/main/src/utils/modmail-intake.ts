import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  DiscordAPIError,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  StringSelectMenuBuilder,
  type ButtonInteraction,
  type MessageEditOptions,
  type Message,
  type StringSelectMenuInteraction,
  type ThreadChannel,
} from "discord.js";
import { Prisma } from "@prisma/client";
import {
  createEmbed,
  getModmailCategories,
  getModmailCategory,
  getOrCreateGuildConfig,
  modmailLogger,
  prisma,
  requireEnv,
  type DevHubClient,
  type EffectiveModmailCategory,
} from "@devhub/shared";
import {
  flushPendingIntake,
  queueUserDmAndDeliver,
} from "./modmail-relay.js";

type ModmailComponentInteraction =
  | ButtonInteraction
  | StringSelectMenuInteraction;

const neonGreen = 0x39ff14;
const categoryCustomIdPrefix = "devhub:modmail:category:";
const issueCustomIdPrefix = "devhub:modmail:issue:";
const confirmYesCustomIdPrefix = "devhub:modmail:confirm-yes:";
const confirmNoCustomIdPrefix = "devhub:modmail:confirm-no:";
const modmailUserLocks = new Map<string, Promise<void>>();

async function withUserLock<T>(
  guildId: string,
  userId: string,
  operation: () => Promise<T>,
): Promise<T> {
  const key = `${guildId}:${userId}`;
  const previous = modmailUserLocks.get(key) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  modmailUserLocks.set(key, current);
  await previous;

  try {
    return await operation();
  } finally {
    release();
    if (modmailUserLocks.get(key) === current) {
      modmailUserLocks.delete(key);
    }
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
  );
}

function isUnknownMember(error: unknown): boolean {
  return (
    error instanceof DiscordAPIError &&
    error.code === RESTJSONErrorCodes.UnknownMember
  );
}

async function fetchModmailChannel(client: DevHubClient, channelId: string) {
  try {
    return await client.channels.fetch(channelId);
  } catch (error) {
    if (
      error instanceof DiscordAPIError &&
      error.code === RESTJSONErrorCodes.UnknownChannel
    ) {
      return null;
    }
    throw error;
  }
}

function categoryMenu(categories: EffectiveModmailCategory[], intakeId: string) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`${categoryCustomIdPrefix}${intakeId}`)
    .setPlaceholder("Choose a category")
    .addOptions(
      categories.map((category) => ({
        label: category.label,
        value: category.key,
        description: category.description,
        emoji: category.emoji,
      })),
    );
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
}

function issueMenu(category: EffectiveModmailCategory, intakeId: string) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`${issueCustomIdPrefix}${intakeId}`)
    .setPlaceholder("Please categorise your issue")
    .addOptions(
      category.issues.map((issue) => ({
        label: issue.label,
        value: issue.key,
        description: issue.description,
        emoji: issue.emoji,
      })),
    );
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
}

function confirmationButtons(intakeId: string) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`${confirmYesCustomIdPrefix}${intakeId}`)
      .setLabel("Yes, open ticket")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`${confirmNoCustomIdPrefix}${intakeId}`)
      .setLabel("No, cancel")
      .setStyle(ButtonStyle.Secondary),
  );
}

function greetingEmbed(username: string) {
  return createEmbed("primary", {
    title: "DevHub Support",
    description:
      `👋 Hey ${username}, thanks for reaching out to support. Just answer a couple of quick questions and we'll be able to get you the help you need.\n\n` +
      "**Please categorise your problem into one of the following categories:**",
    footer: { text: "Modmail is NOT for development questions." },
  }).setColor(neonGreen);
}

function ticketOpenedEmbed() {
  return createEmbed("primary", {
    title: "Ticket in Progress",
    description:
      "**You're now live!** Everything you say here will be forwarded onto staff, and everything they say here will be forwarded onto you.\n\n" +
      "If your original message doesn't have all the key information, or if it is no longer accurate, please send any information here and it'll be passed onto the staff member. The quicker the staff member has all the details, the quicker they can solve your problem.",
  }).setColor(neonGreen);
}

function ticketConfirmationEmbed(categoryLabel: string, issueLabel: string) {
  return createEmbed("primary", {
    title: "Confirm your support ticket",
    description: `Open a **${categoryLabel}** ticket for **${issueLabel}**?`,
  }).setColor(neonGreen);
}

async function saveIncomingMessage(intakeId: string, message: Message): Promise<void> {
  try {
    await prisma.modmailIntakeMessage.create({
      data: {
        intakeId,
        messageId: message.id,
        content: message.content || null,
        attachmentNames: [...message.attachments.values()].map(({ name }) => name),
        attachmentUrls: [...message.attachments.values()].map(({ url }) => url),
        sourceCreatedAt: message.createdAt,
      },
    });
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    const alreadySaved = await prisma.modmailIntakeMessage.findUnique({
      where: { messageId: message.id },
      select: { id: true },
    });
    if (!alreadySaved) throw error;
  }
}

async function getOrCreateIntake(
  guildId: string,
  userId: string,
): Promise<{ id: string; created: boolean }> {
  const existing = await prisma.modmailIntake.findUnique({
    where: { guildId_userId: { guildId, userId } },
    select: { id: true },
  });
  if (existing) return { id: existing.id, created: false };

  try {
    const intake = await prisma.modmailIntake.create({
      data: { guildId, userId },
      select: { id: true },
    });
    return { id: intake.id, created: true };
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    const concurrentIntake = await prisma.modmailIntake.findUnique({
      where: { guildId_userId: { guildId, userId } },
      select: { id: true },
    });
    if (!concurrentIntake) throw error;
    return { id: concurrentIntake.id, created: false };
  }
}

async function sendInitialIntakePrompt(
  message: Message,
  guildId: string,
  intakeId: string,
): Promise<void> {
  const categories = await getModmailCategories(guildId);
  await message.author.send({
    embeds: [greetingEmbed(message.author.username)],
    components: [categoryMenu(categories, intakeId)],
  });
}

async function processIncomingModmailDm(
  client: DevHubClient,
  message: Message,
  guildId: string,
): Promise<void> {
  await getOrCreateGuildConfig(guildId);

  const blocked = await prisma.modmailBlock.findUnique({
    where: { guildId_userId: { guildId, userId: message.author.id } },
  });
  if (blocked) {
    await message.author.send({
      embeds: [
        createEmbed("warning", {
          title: "Modmail unavailable",
          description: "You cannot open a Modmail conversation with this server.",
        }),
      ],
    });
    return;
  }

  const currentTicket = await prisma.modmailTicket.findFirst({
    where: { guildId, userId: message.author.id, status: "OPEN" },
  });
  if (currentTicket?.channelId) {
    const channel = await fetchModmailChannel(client, currentTicket.channelId);
    if (
      channel &&
      (channel.type === ChannelType.GuildText ||
        channel.type === ChannelType.PublicThread)
    ) {
      const intake = await prisma.modmailIntake.findUnique({
        where: { guildId_userId: { guildId, userId: message.author.id } },
        select: { id: true },
      });
      if (intake) {
        await flushPendingIntake(channel, intake.id, currentTicket.id);
      }
      await queueUserDmAndDeliver(client, currentTicket.id, message, channel);
      return;
    }

    await prisma.modmailTicket.update({
      where: { id: currentTicket.id },
      data: { status: "CLOSED", closedAt: new Date(), openKey: null },
    });
  } else if (currentTicket) {
    await prisma.modmailTicket.update({
      where: { id: currentTicket.id },
      data: { status: "CLOSED", closedAt: new Date(), openKey: null },
    });
  }

  const intake = await getOrCreateIntake(guildId, message.author.id);
  await saveIncomingMessage(intake.id, message);
  if (intake.created) await sendInitialIntakePrompt(message, guildId, intake.id);
}

export async function handleIncomingModmailDm(
  client: DevHubClient,
  message: Message,
): Promise<void> {
  if (
    message.author.bot ||
    message.webhookId ||
    message.channel.type !== ChannelType.DM
  ) {
    return;
  }
  const guildId = requireEnv("SUPPORT_GUILD_ID");
  await withUserLock(guildId, message.author.id, () =>
    processIncomingModmailDm(client, message, guildId),
  );
}

function threadName(username: string, categoryKey: string, userId: string): string {
  const safeUsername =
    username.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40) || "user";
  return `ticket-${categoryKey}-${safeUsername}-${userId.slice(-4)}`.slice(0, 100);
}

async function sendTicketStarter(
  thread: ThreadChannel,
  guildId: string,
  userId: string,
  username: string,
  accountCreatedAt: Date,
  category: EffectiveModmailCategory,
  issueLabel: string,
): Promise<Message> {
  let joinedAt = "Not a member of the support server";
  try {
    const member = await thread.guild.members.fetch(userId);
    joinedAt = member.joinedTimestamp
      ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:F>`
      : "Unavailable";
  } catch (error) {
    if (!isUnknownMember(error)) throw error;
  }

  const pastCaseCount = await prisma.modCase.count({
    where: { guildId, targetUserId: userId },
  });
  return thread.send({
    embeds: [
      createEmbed("primary", {
        title: "New Modmail ticket",
        description: `A support conversation has started with **${username}**.`,
        fields: [
          { name: "User ID", value: userId, inline: true },
          {
            name: "Account created",
            value: `<t:${Math.floor(accountCreatedAt.getTime() / 1000)}:F>`,
            inline: true,
          },
          { name: "Joined support server", value: joinedAt, inline: false },
          { name: "Past moderation cases", value: String(pastCaseCount), inline: true },
          { name: "Category", value: `${category.emoji} ${category.label}`, inline: true },
          { name: "Issue", value: issueLabel, inline: true },
        ],
      }),
    ],
    allowedMentions: { parse: [] },
  });
}

async function openTicketForIntake(
  client: DevHubClient,
  intakeId: string,
): Promise<void> {
  const intake = await prisma.modmailIntake.findUnique({
    where: { id: intakeId },
    include: { messages: { orderBy: { sourceCreatedAt: "asc" } } },
  });
  if (!intake?.categoryKey || !intake.issueKey) {
    throw new Error("The Modmail intake is missing its selected category or issue.");
  }
  const category = await getModmailCategory(intake.guildId, intake.categoryKey);
  if (!category) throw new Error(`Unknown Modmail category ${intake.categoryKey}.`);
  if (!category.channelId || !category.supportRoleId) {
    throw new Error(`The ${category.label} Modmail channel and support role are not configured.`);
  }

  const issue = category.issues.find(({ key }) => key === intake.issueKey);
  if (!issue) throw new Error(`Unknown issue ${intake.issueKey} for ${category.label}.`);
  const guild = await client.guilds.fetch(intake.guildId);
  const parent = await guild.channels.fetch(category.channelId);
  if (!parent || parent.type !== ChannelType.GuildText) {
    throw new Error(`Configured ${category.label} parent channel is not a text channel.`);
  }
  const supportRole = await guild.roles.fetch(category.supportRoleId);
  if (!supportRole) {
    throw new Error(`Configured ${category.label} support role does not exist.`);
  }

  const botMember = await guild.members.fetchMe();
  const requiredBotPermissions = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.CreatePublicThreads,
    PermissionFlagsBits.SendMessagesInThreads,
    PermissionFlagsBits.ManageThreads,
  ];
  if (!parent.permissionsFor(botMember)?.has(requiredBotPermissions)) {
    throw new Error(`The bot lacks permission to create or use threads in #${parent.name}.`);
  }
  const requiredStaffPermissions = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.SendMessagesInThreads,
  ];
  if (!parent.permissionsFor(supportRole)?.has(requiredStaffPermissions)) {
    throw new Error(
      `The ${category.label} support role must be able to view the parent channel and send messages in threads.`,
    );
  }

  const openKey = `${intake.guildId}:${intake.userId}`;
  let ticket = await prisma.modmailTicket.findFirst({
    where: { guildId: intake.guildId, userId: intake.userId, status: "OPEN" },
  });
  let thread: ThreadChannel | null = null;
  if (ticket?.channelId) {
    const existingChannel = await fetchModmailChannel(client, ticket.channelId);
    if (
      existingChannel &&
      (existingChannel.type === ChannelType.GuildText ||
        existingChannel.type === ChannelType.PublicThread)
    ) {
      await flushPendingIntake(existingChannel, intake.id, ticket.id);
      return;
    }
    await prisma.modmailTicket.update({
      where: { id: ticket.id },
      data: { status: "CLOSED", closedAt: new Date(), openKey: null },
    });
    ticket = null;
  } else if (ticket) {
    await prisma.modmailTicket.update({
      where: { id: ticket.id },
      data: { status: "CLOSED", closedAt: new Date(), openKey: null },
    });
    ticket = null;
  }

  const firstMessage = intake.messages[0];
  const username = firstMessage?.messageId
    ? (await client.users.fetch(intake.userId)).username
    : intake.userId;
  thread = await parent.threads.create({
    name: threadName(username, category.key, intake.userId),
    autoArchiveDuration: 1440,
    reason: `Open ${category.label} Modmail ticket for ${intake.userId}`,
  });

  try {
    ticket = await prisma.modmailTicket.upsert({
      where: { openKey },
      create: {
        guildId: intake.guildId,
        userId: intake.userId,
        channelId: thread.id,
        openKey,
        status: "OPEN",
        categoryKey: category.key,
        categoryLabel: category.label,
        issueKey: issue.key,
        issueLabel: issue.label,
        supportRoleId: category.supportRoleId,
      },
      update: {},
    });
  } catch (error) {
    await thread.setArchived(true, "Could not save the Modmail ticket.");
    throw error;
  }

  if (ticket.channelId !== thread.id) {
    await thread.setArchived(true, "Another Modmail ticket was opened concurrently.");
    const currentChannel = ticket.channelId
      ? await fetchModmailChannel(client, ticket.channelId)
      : null;
    if (
      !currentChannel ||
      (currentChannel.type !== ChannelType.GuildText &&
        currentChannel.type !== ChannelType.PublicThread)
    ) {
      throw new Error(`Open Modmail ticket ${ticket.id} points to a missing channel.`);
    }
    await flushPendingIntake(currentChannel, intake.id, ticket.id);
    return;
  }

  const starterMessage = await sendTicketStarter(
    thread,
    intake.guildId,
    intake.userId,
    username,
    (await client.users.fetch(intake.userId)).createdAt,
    category,
    issue.label,
  );
  await prisma.modmailTicket.update({
    where: { id: ticket.id },
    data: { lastStaffMessageId: starterMessage.id },
  });
  await parent.send({
    content: `<@&${category.supportRoleId}> New ${category.label} Modmail ticket: <#${thread.id}>`,
    allowedMentions: { roles: [category.supportRoleId], parse: [] },
  });
  const user = await client.users.fetch(intake.userId);
  await user.send({ embeds: [ticketOpenedEmbed()] });
  await flushPendingIntake(thread, intake.id, ticket.id);
  modmailLogger.success("Opened category Modmail ticket.", {
    guildId: intake.guildId,
    userId: intake.userId,
    channelId: thread.id,
    category: category.key,
    issue: issue.key,
  });
}

async function editInteractionMessage(
  interaction: ModmailComponentInteraction,
  options: MessageEditOptions,
): Promise<void> {
  await interaction.message.edit(options);
}

async function handleCategorySelection(
  interaction: StringSelectMenuInteraction,
  guildId: string,
  intakeId: string,
): Promise<void> {
  const intake = await prisma.modmailIntake.findUnique({
    where: { id: intakeId, guildId, userId: interaction.user.id },
  });
  const category = await getModmailCategory(guildId, interaction.values[0] ?? "");
  if (!intake || intake.status !== "CATEGORY" || !category) {
    await editInteractionMessage(interaction, {
      content: "This Modmail selection has expired. Send a new message to start again.",
      embeds: [],
      components: [],
    });
    return;
  }
  if (!category.channelId || !category.supportRoleId) {
    await editInteractionMessage(interaction, {
      content: `${category.label} is not available yet. Please choose another category or contact server staff.`,
      embeds: [greetingEmbed(interaction.user.username)],
      components: [categoryMenu(await getModmailCategories(guildId), intake.id)],
    });
    return;
  }

  const updated = await prisma.modmailIntake.updateMany({
    where: { id: intake.id, status: "CATEGORY" },
    data: { status: "ISSUE", categoryKey: category.key },
  });
  if (updated.count !== 1) {
    await editInteractionMessage(interaction, {
      content: "This Modmail selection has expired. Send a new message to start again.",
      embeds: [],
      components: [],
    });
    return;
  }

  await editInteractionMessage(interaction, {
    content: "",
    embeds: [
      createEmbed("primary", {
        title: `${category.emoji} ${category.label}`,
        description: "Please categorise your issue.",
      }).setColor(neonGreen),
    ],
    components: [issueMenu(category, intake.id)],
  });
}

async function handleIssueSelection(
  interaction: StringSelectMenuInteraction,
  guildId: string,
  intakeId: string,
): Promise<void> {
  const intake = await prisma.modmailIntake.findUnique({
    where: { id: intakeId, guildId, userId: interaction.user.id },
  });
  const category = intake?.categoryKey
    ? await getModmailCategory(guildId, intake.categoryKey)
    : null;
  const issue = category?.issues.find(({ key }) => key === interaction.values[0]);
  if (!intake || intake.status !== "ISSUE" || !category || !issue) {
    await editInteractionMessage(interaction, {
      content: "This Modmail selection has expired. Send a new message to start again.",
      embeds: [],
      components: [],
    });
    return;
  }

  const updated = await prisma.modmailIntake.updateMany({
    where: { id: intake.id, status: "ISSUE" },
    data: { status: "CONFIRM", issueKey: issue.key },
  });
  if (updated.count !== 1) {
    await editInteractionMessage(interaction, {
      content: "This Modmail selection has expired. Send a new message to start again.",
      embeds: [],
      components: [],
    });
    return;
  }

  await editInteractionMessage(interaction, {
    content: "",
    embeds: [ticketConfirmationEmbed(category.label, issue.label)],
    components: [confirmationButtons(intake.id)],
  });
}

async function handleConfirmation(
  interaction: ButtonInteraction,
  guildId: string,
  client: DevHubClient,
  intakeId: string,
): Promise<void> {
  const intake = await prisma.modmailIntake.findUnique({
    where: { id: intakeId, guildId, userId: interaction.user.id },
  });
  if (!intake || intake.status !== "CONFIRM") {
    await editInteractionMessage(interaction, {
      content: "This Modmail confirmation has expired. Send a new message to start again.",
      embeds: [],
      components: [],
    });
    return;
  }

  if (interaction.customId.startsWith(confirmNoCustomIdPrefix)) {
    const deleted = await prisma.modmailIntake.deleteMany({
      where: { id: intake.id, status: "CONFIRM" },
    });
    if (deleted.count !== 1) {
      await editInteractionMessage(interaction, {
        content: "This Modmail confirmation has expired. Send a new message to start again.",
        embeds: [],
        components: [],
      });
      return;
    }
    await editInteractionMessage(interaction, {
      content: "Ticket cancelled. Send a message whenever you need support.",
      embeds: [],
      components: [],
    });
    return;
  }

  const updated = await prisma.modmailIntake.updateMany({
    where: { id: intake.id, status: "CONFIRM" },
    data: { status: "OPENING" },
  });
  if (updated.count !== 1) {
    await editInteractionMessage(interaction, {
      content: "This Modmail confirmation has expired. Send a new message to start again.",
      embeds: [],
      components: [],
    });
    return;
  }

  await editInteractionMessage(interaction, {
    content: "Opening your support ticket…",
    embeds: [],
    components: [],
  });
  try {
    await openTicketForIntake(client, intake.id);
  } catch (error) {
    modmailLogger.error("Could not open the category Modmail ticket.", {
      error,
      guildId,
      userId: interaction.user.id,
      intakeId: intake.id,
    });
    await prisma.modmailIntake.updateMany({
      where: { id: intake.id, status: "OPENING" },
      data: { status: "CONFIRM" },
    });
    await interaction.user.send({
      embeds: [
        createEmbed("danger", {
          title: "Ticket could not be opened",
          description: "Please confirm again to retry, or contact server staff.",
        }),
      ],
      components: [confirmationButtons(intake.id)],
    });
  }
}

export async function handleModmailComponent(
  client: DevHubClient,
  interaction: ModmailComponentInteraction,
): Promise<void> {
  if (interaction.guildId || !interaction.isRepliable()) return;
  const componentPrefixes = [
    categoryCustomIdPrefix,
    issueCustomIdPrefix,
    confirmYesCustomIdPrefix,
    confirmNoCustomIdPrefix,
  ];
  const prefix = componentPrefixes.find((item) =>
    interaction.customId.startsWith(item),
  );
  if (!prefix) return;
  const intakeId = interaction.customId.slice(prefix.length);
  if (!intakeId) return;

  await interaction.deferUpdate();
  const guildId = requireEnv("SUPPORT_GUILD_ID");
  await withUserLock(guildId, interaction.user.id, async () => {
    if (interaction.isStringSelectMenu()) {
      if (prefix === categoryCustomIdPrefix) {
        await handleCategorySelection(interaction, guildId, intakeId);
      } else {
        await handleIssueSelection(interaction, guildId, intakeId);
      }
      return;
    }
    await handleConfirmation(interaction, guildId, client, intakeId);
  });
}
