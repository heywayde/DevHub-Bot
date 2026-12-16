import {
  ChannelType,
  DiscordAPIError,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  type Client,
  type DMChannel,
  type GuildMember,
  type Message,
  type TextChannel,
  type ThreadChannel,
} from "discord.js";
import { createEmbed } from "@devhub/shared";
import type { ModmailTicket } from "@prisma/client";

export type ModmailChannel = TextChannel | ThreadChannel;

export interface ModmailAttachment {
  name: string;
  url: string;
}

export interface StaffRelayPayload {
  senderId: string;
  senderTag: string;
  content: string | null;
  attachments: ModmailAttachment[];
  createdAt: Date;
  deliveryId: string;
  anonymous: boolean;
}

const neonGreen = 0x39ff14;

export function relayMarker(deliveryId: string): string {
  return `DevHub Modmail Relay: ${deliveryId}`;
}

function attachmentFields(attachments: ModmailAttachment[]) {
  return attachments.slice(0, 10).map((attachment, index) => ({
    name: `Attachment ${index + 1}: ${attachment.name.slice(0, 200) || "file"}`,
    value: attachment.url.slice(0, 1024),
  }));
}

export function hasModmailStaffMemberAccess(
  member: GuildMember,
  supportRoleId: string | null,
  moderatorRoleId: string | null,
): boolean {
  if (
    member.permissions.has(PermissionFlagsBits.ManageGuild) ||
    member.permissions.has(PermissionFlagsBits.ManageMessages)
  ) {
    return true;
  }
  return [supportRoleId, moderatorRoleId].some(
    (roleId) => roleId !== null && member.roles.cache.has(roleId),
  );
}

export async function forwardDmToTicket(
  channel: ModmailChannel,
  authorTag: string,
  authorId: string,
  content: string | null,
  attachments: ModmailAttachment[],
  createdAt: Date,
  deliveryId?: string,
  pingTarget?: { kind: "user" | "role"; id: string },
): Promise<Message> {
  if (channel.type === ChannelType.PublicThread && channel.archived) {
    await channel.setArchived(false, "Reopen active Modmail ticket for a new user message.");
  }
  const embed = createEmbed("neutral", {
    author: { name: `${authorTag} (${authorId})` },
    description: content || (attachments.length ? "Attachments sent." : "(No text content)"),
    fields: attachmentFields(attachments),
  }).setTimestamp(createdAt);
  if (deliveryId) embed.setFooter({ text: relayMarker(deliveryId) });
  return channel.send({
    ...(pingTarget
      ? { content: pingTarget.kind === "user" ? `<@${pingTarget.id}>` : `<@&${pingTarget.id}>` }
      : {}),
    embeds: [embed],
    allowedMentions: pingTarget
      ? pingTarget.kind === "user"
        ? { users: [pingTarget.id], parse: [] }
        : { roles: [pingTarget.id], parse: [] }
      : { parse: [] },
  });
}

export async function forwardStaffMessageToUser(
  client: Client,
  ticket: ModmailTicket,
  payload: StaffRelayPayload,
  channel: ModmailChannel,
): Promise<Message | null> {
  const embed = createEmbed("primary", {
    title: "DevHub Support",
    description:
      payload.content ||
      (payload.attachments.length
        ? "An attachment was sent by support."
        : "(No text content)"),
    fields: attachmentFields(payload.attachments),
  })
    .setColor(neonGreen)
    .setAuthor({
      name: payload.anonymous ? "DevHub Support Team" : payload.senderTag,
    })
    .setTimestamp(payload.createdAt)
    .setFooter({ text: relayMarker(payload.deliveryId) });

  try {
    const user = await client.users.fetch(ticket.userId);
    return await user.send({ embeds: [embed], allowedMentions: { parse: [] } });
  } catch (error) {
    if (
      error instanceof DiscordAPIError &&
      error.code === RESTJSONErrorCodes.CannotSendMessagesToThisUser
    ) {
      if (!channel.isSendable()) {
        throw new Error("Cannot notify the ticket thread that the user's DMs are disabled.", {
          cause: error,
        });
      }
      await channel.send({
        embeds: [
          createEmbed("warning", {
            title: "Could not deliver staff message",
            description: "The user has DMs disabled. Their message was not delivered.",
          }),
        ],
        allowedMentions: { parse: [] },
      });
      return null;
    }
    throw error;
  }
}

export async function findExistingRelayDelivery(
  channel: ModmailChannel | DMChannel,
  deliveryId: string,
): Promise<Message | undefined> {
  const marker = relayMarker(deliveryId);
  const recentMessages = await channel.messages.fetch({ limit: 100 });
  return recentMessages.find((message) =>
    message.embeds.some((embed) => embed.footer?.text === marker),
  );
}

