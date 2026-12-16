import {
  ChannelType,
  DiscordAPIError,
  RESTJSONErrorCodes,
  type Client,
  type DMChannel,
  type Message,
} from "discord.js";
import { Prisma } from "@prisma/client";
import {
  getModmailConfig,
  modmailLogger,
  prisma,
} from "@devhub/shared";
import type { ModmailRelayDirection, ModmailRelayMessage, ModmailTicket } from "@prisma/client";
import {
  findExistingRelayDelivery,
  forwardDmToTicket,
  forwardStaffMessageToUser,
  hasModmailStaffMemberAccess,
  type ModmailChannel,
  type ModmailAttachment,
  type StaffRelayPayload,
} from "./modmail.js";
import {
  announceTicketClaim,
  claimTicketIfUnclaimed,
} from "./modmail-claims.js";

type RelayChannel = ModmailChannel | DMChannel;

const discordEpoch = 1_420_070_400_000n;
const ticketLocks = new Map<string, Promise<void>>();

async function withTicketLock<T>(
  ticketId: string,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = ticketLocks.get(ticketId) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  ticketLocks.set(ticketId, current);
  await previous;

  try {
    return await operation();
  } finally {
    release();
    if (ticketLocks.get(ticketId) === current) ticketLocks.delete(ticketId);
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

function serializeStaffMessage(message: Message): StaffRelayPayload {
  const attachments = [...message.attachments.values()].map(({ name, url }) => ({
    name,
    url,
  }));
  const embedContent = message.embeds
    .map((embed) =>
      [
        embed.author?.name,
        embed.title,
        embed.description,
        ...embed.fields.map((field) => `${field.name}: ${field.value}`),
        embed.footer?.text,
      ]
        .filter((part): part is string => Boolean(part))
        .join("\n"),
    )
    .filter(Boolean)
    .join("\n\n");
  const stickers = [...message.stickers.values()].map(({ name }) => name);

  return {
    senderId: message.author.id,
    senderTag: message.author.tag,
    content:
      message.content ||
      embedContent ||
      (stickers.length ? `Sticker sent by support: ${stickers.join(", ")}` : null),
    attachments,
    createdAt: message.createdAt,
    deliveryId: "",
    anonymous: false,
  };
}

async function saveRelayMessage(
  ticketId: string,
  sourceMessageId: string,
  direction: ModmailRelayDirection,
  senderId: string,
  senderTag: string,
  content: string | null,
  attachments: ModmailAttachment[],
  sourceCreatedAt: Date,
  anonymous = false,
): Promise<ModmailRelayMessage> {
  try {
    return await prisma.modmailRelayMessage.create({
      data: {
        ticketId,
        sourceMessageId,
        direction,
        senderId,
        senderTag,
        content,
        attachmentNames: attachments.map(({ name }) => name),
        attachmentUrls: attachments.map(({ url }) => url),
        sourceCreatedAt,
        anonymous,
      },
    });
  } catch (error) {
    if (!isUniqueConstraintError(error)) throw error;
    const existing = await prisma.modmailRelayMessage.findUnique({
      where: { sourceMessageId },
    });
    if (!existing || existing.ticketId !== ticketId || existing.direction !== direction) {
      throw error;
    }
    return existing;
  }
}

async function advanceCheckpoint(
  ticketId: string,
  direction: ModmailRelayDirection,
  messageId: string,
): Promise<void> {
  const ticket = await prisma.modmailTicket.findUnique({
    where: { id: ticketId },
    select: { lastUserMessageId: true, lastStaffMessageId: true },
  });
  if (!ticket) throw new Error(`Modmail ticket ${ticketId} no longer exists.`);
  const lastMessageId =
    direction === "USER_TO_STAFF"
      ? ticket.lastUserMessageId
      : ticket.lastStaffMessageId;
  if (lastMessageId && BigInt(lastMessageId) >= BigInt(messageId)) return;
  await prisma.modmailTicket.update({
    where: { id: ticketId },
    data:
      direction === "USER_TO_STAFF"
        ? { lastUserMessageId: messageId }
        : { lastStaffMessageId: messageId },
  });
}

function attachmentsFromRelay(relay: ModmailRelayMessage): ModmailAttachment[] {
  return relay.attachmentNames.map((name, index) => ({
    name,
    url: relay.attachmentUrls[index] ?? "",
  }));
}

async function getTicketChannel(
  client: Client,
  ticket: ModmailTicket,
): Promise<ModmailChannel | null> {
  if (!ticket.channelId) return null;
  const channel = await client.channels.fetch(ticket.channelId);
  if (
    !channel ||
    (channel.type !== ChannelType.GuildText &&
      channel.type !== ChannelType.PublicThread)
  ) {
    return null;
  }
  return channel;
}

async function deliverPendingRelays(
  client: Client,
  ticketId: string,
  channel: ModmailChannel,
): Promise<void> {
  let dmChannel: DMChannel | undefined;

  while (true) {
    const pending = await prisma.modmailRelayMessage.findMany({
      where: { ticketId, deliveredAt: null, failedAt: null },
      orderBy: [{ sourceCreatedAt: "asc" }, { createdAt: "asc" }],
    });
    if (pending.length === 0) return;

    let ticket = await prisma.modmailTicket.findUnique({ where: { id: ticketId } });
    if (!ticket || ticket.status !== "OPEN") return;

    for (const relay of pending) {
      await prisma.modmailRelayMessage.update({
        where: { id: relay.id },
        data: { attempts: { increment: 1 } },
      });

      let destination: RelayChannel;
      let existing: Message | undefined;
      let delivered: Message | null;
      if (relay.direction === "USER_TO_STAFF") {
        destination = channel;
        existing = await findExistingRelayDelivery(channel, relay.id);
        if (existing) {
          delivered = existing;
        } else {
          ticket = await prisma.modmailTicket.findUnique({ where: { id: ticketId } });
          if (!ticket || ticket.status !== "OPEN") return;
          const pingTarget = ticket.claimedById
            ? { kind: "user" as const, id: ticket.claimedById }
            : ticket.supportRoleId
              ? { kind: "role" as const, id: ticket.supportRoleId }
              : undefined;
          delivered = await forwardDmToTicket(
            channel,
            relay.senderTag,
            relay.senderId,
            relay.content,
            attachmentsFromRelay(relay),
            relay.sourceCreatedAt,
            relay.id,
            pingTarget,
          );
        }
      } else {
        if (!dmChannel) {
          const user = await client.users.fetch(ticket.userId);
          dmChannel = await user.createDM();
        }
        destination = dmChannel;
        existing = await findExistingRelayDelivery(dmChannel, relay.id);
        if (existing) {
          delivered = existing;
        } else {
          const payload: StaffRelayPayload = {
            senderId: relay.senderId,
            senderTag: relay.senderTag,
            content: relay.content,
            attachments: attachmentsFromRelay(relay),
            createdAt: relay.sourceCreatedAt,
            deliveryId: relay.id,
            anonymous: relay.anonymous,
          };
          delivered = await forwardStaffMessageToUser(
            client,
            ticket,
            payload,
            channel,
          );
        }
      }

      if (!delivered) {
        await prisma.modmailRelayMessage.update({
          where: { id: relay.id },
          data: { failedAt: new Date() },
        });
        modmailLogger.warn("Modmail relay could not be delivered because user DMs are disabled.", {
          ticketId,
          relayId: relay.id,
          direction: relay.direction,
          userId: ticket.userId,
        });
        continue;
      }

      await prisma.modmailRelayMessage.update({
        where: { id: relay.id },
        data: {
          deliveredAt: new Date(),
          destinationMessageId: delivered.id,
        },
      });
    }
  }
}

async function flushPendingIntakeUnlocked(
  channel: ModmailChannel,
  intakeId: string,
  ticketId: string,
): Promise<void> {
  while (true) {
    const messages = await prisma.modmailIntakeMessage.findMany({
      where: { intakeId, deliveredAt: null },
      include: { intake: { select: { userId: true } } },
      orderBy: [{ sourceCreatedAt: "asc" }, { createdAt: "asc" }],
    });
    if (messages.length === 0) break;

    for (const message of messages) {
      const existing = await findExistingRelayDelivery(channel, message.messageId);
      const delivered =
        existing ??
        (await forwardDmToTicket(
          channel,
          `User (${message.intake.userId})`,
          message.intake.userId,
          message.content,
          message.attachmentNames.map((name, index) => ({
            name,
            url: message.attachmentUrls[index] ?? "",
          })),
          message.sourceCreatedAt,
          message.messageId,
        ));
      await prisma.modmailIntakeMessage.update({
        where: { id: message.id },
        data: { deliveredAt: new Date() },
      });
      await advanceCheckpoint(ticketId, "USER_TO_STAFF", message.messageId);
    }
  }
  await prisma.modmailIntake.delete({ where: { id: intakeId } });
}

export async function flushPendingIntake(
  channel: ModmailChannel,
  intakeId: string,
  ticketId: string,
): Promise<void> {
  await withTicketLock(ticketId, () =>
    flushPendingIntakeUnlocked(channel, intakeId, ticketId),
  );
}

export async function queueUserDmAndDeliver(
  client: Client,
  ticketId: string,
  message: Message,
  channel: ModmailChannel,
): Promise<void> {
  await withTicketLock(ticketId, async () => {
    await saveRelayMessage(
      ticketId,
      message.id,
      "USER_TO_STAFF",
      message.author.id,
      message.author.tag,
      message.content || null,
      [...message.attachments.values()].map(({ name, url }) => ({ name, url })),
      message.createdAt,
    );
    await advanceCheckpoint(ticketId, "USER_TO_STAFF", message.id);
    await deliverPendingRelays(client, ticketId, channel);
  });
}

export async function queueStaffMessageAndDeliver(
  client: Client,
  ticket: ModmailTicket,
  message: Message,
  channel: ModmailChannel,
): Promise<boolean> {
  return withTicketLock(ticket.id, async () => {
    const payload = serializeStaffMessage(message);
    const relay = await saveRelayMessage(
      ticket.id,
      message.id,
      "STAFF_TO_USER",
      payload.senderId,
      payload.senderTag,
      payload.content,
      payload.attachments,
      payload.createdAt,
    );
    await advanceCheckpoint(ticket.id, "STAFF_TO_USER", message.id);
    await deliverPendingRelays(client, ticket.id, channel);
    const updated = await prisma.modmailRelayMessage.findUnique({
      where: { id: relay.id },
      select: { deliveredAt: true },
    });
    return updated?.deliveredAt !== null && updated?.deliveredAt !== undefined;
  });
}

export async function queueStaffReplyAndDeliver(
  client: Client,
  ticket: ModmailTicket,
  channel: ModmailChannel,
  input: {
    interactionId: string;
    senderId: string;
    senderTag: string;
    content: string;
    createdAt: Date;
    anonymous: boolean;
  },
): Promise<boolean> {
  return withTicketLock(ticket.id, async () => {
    const relay = await saveRelayMessage(
      ticket.id,
      input.interactionId,
      "STAFF_TO_USER",
      input.senderId,
      input.senderTag,
      input.content,
      [],
      input.createdAt,
      input.anonymous,
    );
    await advanceCheckpoint(ticket.id, "STAFF_TO_USER", input.interactionId);
    await deliverPendingRelays(client, ticket.id, channel);
    const updated = await prisma.modmailRelayMessage.findUnique({
      where: { id: relay.id },
      select: { deliveredAt: true },
    });
    return updated?.deliveredAt !== null && updated?.deliveredAt !== undefined;
  });
}

async function fetchMessagesAfter(
  channel: RelayChannel,
  lastMessageId: string | null,
  since: Date,
): Promise<Message[]> {
  let cursor =
    lastMessageId ??
    ((BigInt(Math.max(since.getTime(), Number(discordEpoch)) - Number(discordEpoch)) << 22n) + 1n)
      .toString();
  const messages: Message[] = [];

  for (let pageNumber = 0; pageNumber < 100; pageNumber += 1) {
    const batch = await channel.messages.fetch({ after: cursor, limit: 100 });
    const ordered = [...batch.values()]
      .filter((message) => BigInt(message.id) > BigInt(cursor))
      .sort((left, right) =>
        BigInt(left.id) < BigInt(right.id) ? -1 : BigInt(left.id) > BigInt(right.id) ? 1 : 0,
      );
    if (ordered.length === 0) break;

    messages.push(...ordered);
    const nextCursor = ordered[ordered.length - 1]!.id;
    if (nextCursor === cursor || ordered.length < 100) break;
    cursor = nextCursor;
  }
  return messages;
}

async function recoverTicketHistory(
  client: Client,
  ticket: ModmailTicket,
  channel: ModmailChannel,
): Promise<void> {
  const user = await client.users.fetch(ticket.userId);
  const dmChannel = await user.createDM();
  const userMessages = await fetchMessagesAfter(
    dmChannel,
    ticket.lastUserMessageId,
    ticket.createdAt,
  );
  for (const message of userMessages) {
    if (!message.author.bot && message.author.id === ticket.userId) {
      await saveRelayMessage(
        ticket.id,
        message.id,
        "USER_TO_STAFF",
        message.author.id,
        message.author.tag,
        message.content || null,
        [...message.attachments.values()].map(({ name, url }) => ({ name, url })),
        message.createdAt,
      );
    }
    await advanceCheckpoint(ticket.id, "USER_TO_STAFF", message.id);
  }

  const guild = await client.guilds.fetch(ticket.guildId);
  const config = await getModmailConfig(ticket.guildId);
  const staffMessages = await fetchMessagesAfter(
    channel,
    ticket.lastStaffMessageId,
    ticket.createdAt,
  );
  for (const message of staffMessages) {
    if (message.author.bot || message.webhookId) {
      await advanceCheckpoint(ticket.id, "STAFF_TO_USER", message.id);
      continue;
    }

    let member;
    try {
      member = message.member ?? (await guild.members.fetch(message.author.id));
    } catch (error) {
      if (!isUnknownMember(error)) throw error;
      await advanceCheckpoint(ticket.id, "STAFF_TO_USER", message.id);
      continue;
    }
    if (
      !hasModmailStaffMemberAccess(
        member,
        ticket.supportRoleId,
        config.moderatorRoleId,
      )
    ) {
      await advanceCheckpoint(ticket.id, "STAFF_TO_USER", message.id);
      continue;
    }

    const payload = serializeStaffMessage(message);
    await saveRelayMessage(
      ticket.id,
      message.id,
      "STAFF_TO_USER",
      payload.senderId,
      payload.senderTag,
      payload.content,
      payload.attachments,
      payload.createdAt,
    );
    await advanceCheckpoint(ticket.id, "STAFF_TO_USER", message.id);

    const currentTicket = await prisma.modmailTicket.findUnique({
      where: { id: ticket.id },
    });
    if (currentTicket && !currentTicket.claimedById) {
      const claimed = await claimTicketIfUnclaimed(ticket.id, message.author.id);
      if (claimed) await announceTicketClaim(channel, message.author.id);
    }
  }
}

export async function recoverPendingModmail(client: Client): Promise<void> {
  const tickets = await prisma.modmailTicket.findMany({
    where: { status: "OPEN" },
  });
  for (const ticket of tickets) {
    try {
      await withTicketLock(ticket.id, async () => {
        const channel = await getTicketChannel(client, ticket);
        if (!channel) {
          modmailLogger.warn("Cannot resume Modmail relays for a missing ticket channel.", {
            ticketId: ticket.id,
            channelId: ticket.channelId,
          });
          return;
        }

        const intake = await prisma.modmailIntake.findUnique({
          where: { guildId_userId: { guildId: ticket.guildId, userId: ticket.userId } },
          select: { id: true },
        });
        if (intake) {
          await flushPendingIntakeUnlocked(channel, intake.id, ticket.id);
        }
        await prisma.modmailRelayMessage.updateMany({
          where: { ticketId: ticket.id, deliveredAt: null, failedAt: { not: null } },
          data: { failedAt: null },
        });
        await deliverPendingRelays(client, ticket.id, channel);
        const currentTicket = await prisma.modmailTicket.findUnique({
          where: { id: ticket.id },
        });
        if (currentTicket?.status === "OPEN") {
          await recoverTicketHistory(client, currentTicket, channel);
        }
        await deliverPendingRelays(client, ticket.id, channel);
      });
    } catch (error) {
      modmailLogger.error("Could not resume Modmail ticket relays after startup.", {
        error,
        ticketId: ticket.id,
        channelId: ticket.channelId,
        userId: ticket.userId,
      });
    }
  }
}

