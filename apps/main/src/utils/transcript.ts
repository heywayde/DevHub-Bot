import type { Message, TextChannel, ThreadChannel } from "discord.js";

export interface TicketTranscriptMetadata {
  id: string;
  guildId: string;
  userId: string;
  createdAt: Date;
  closedAt: Date;
  reason?: string;
}

export interface TicketTranscriptFiles {
  markdown: Buffer;
  html: Buffer;
}

function escapeMarkdown(value: string): string {
  return value
    .replace(/[\\`*_{}[\]()#+\-.!|]/g, "\\$&")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export async function fetchTicketMessages(
  channel: TextChannel | ThreadChannel,
): Promise<Message[]> {
  const messages: Message[] = [];
  let before: string | undefined;

  while (true) {
    const batch = await channel.messages.fetch({
      limit: 100,
      ...(before ? { before } : {}),
    });
    if (batch.size === 0) break;

    messages.push(...batch.values());
    const oldestMessage = batch.last();
    if (!oldestMessage || batch.size < 100) break;
    before = oldestMessage.id;
  }

  return messages.sort((left, right) => left.createdTimestamp - right.createdTimestamp);
}

export function buildTicketTranscript(
  messages: Message[],
  ticket: TicketTranscriptMetadata,
): TicketTranscriptFiles {
  const reason = ticket.reason?.trim() || "No reason provided";
  const markdownLines = [
    "# DevHub Modmail Transcript",
    "",
    `- Ticket: \`${ticket.id}\``,
    `- Guild: \`${ticket.guildId}\``,
    `- User: \`${ticket.userId}\``,
    `- Opened: ${ticket.createdAt.toISOString()}`,
    `- Closed: ${ticket.closedAt.toISOString()}`,
    `- Close reason: ${escapeMarkdown(reason)}`,
    "",
    "---",
    "",
  ];
  const htmlMessages: string[] = [];

  for (const message of messages) {
    const timestamp = message.createdAt.toISOString();
    const author = message.author.tag;
    const body = [
      message.content,
      ...message.embeds.flatMap((embed) => [
        embed.author?.name ? `Embed author: ${embed.author.name}` : undefined,
        embed.title,
        embed.description,
        ...embed.fields.map((field) => `${field.name}: ${field.value}`),
        embed.footer?.text ? `Embed footer: ${embed.footer.text}` : undefined,
      ]),
      ...message.attachments.map(
        (attachment) => `${attachment.name}: ${attachment.url}`,
      ),
    ]
      .filter((part): part is string => Boolean(part))
      .join("\n\n");
    const content = body || "(No text content)";

    markdownLines.push(
      `## ${escapeMarkdown(author)} — ${timestamp}`,
      "",
      ...content.split("\n").map((line) => `> ${escapeMarkdown(line)}`),
      "",
    );
    htmlMessages.push(
      `<article><header><strong>${escapeHtml(author)}</strong><time datetime="${escapeHtml(timestamp)}">${escapeHtml(timestamp)}</time></header><pre>${escapeHtml(content)}</pre></article>`,
    );
  }

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DevHub Modmail Transcript</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;max-width:900px;margin:2rem auto;padding:0 1rem;color:#24292f;background:#f6f8fa}
header,section{margin-bottom:1.5rem}article{background:#fff;border:1px solid #d0d7de;border-radius:8px;margin:1rem 0;padding:1rem}
article header{display:flex;justify-content:space-between;gap:1rem;border-bottom:1px solid #d8dee4;padding-bottom:.5rem}
time{color:#57606a;font-size:.85rem}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;margin:.75rem 0 0}
</style>
</head>
<body>
<header><h1>DevHub Modmail Transcript</h1>
<p>Ticket <code>${escapeHtml(ticket.id)}</code> · User <code>${escapeHtml(ticket.userId)}</code></p>
<p>Opened ${escapeHtml(ticket.createdAt.toISOString())} · Closed ${escapeHtml(ticket.closedAt.toISOString())}</p>
<p>Close reason: ${escapeHtml(reason)}</p></header>
<main>${htmlMessages.join("\n")}</main>
</body>
</html>`;

  return {
    markdown: Buffer.from(markdownLines.join("\n"), "utf8"),
    html: Buffer.from(html, "utf8"),
  };
}
