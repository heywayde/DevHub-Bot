import { randomUUID } from "node:crypto";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  FileUploadBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import type {
  MarketplaceCategory,
  MarketplacePost,
  MarketplacePostStatus,
} from "@prisma/client";
import { createEmbed } from "@devhub/shared";
import {
  applicationRoleTracks,
} from "../config/applications.js";
import {
  hiringRoleOptions,
  postPaymentAgreements,
  postPaymentMethods,
  postRepostCooldownMs,
  postSections,
  postSessionTimeoutMs,
  type PostingSectionKey,
} from "../config/posting.js";

export interface PostSession {
  id: string;
  userId: string;
  guildId: string;
  section: PostingSectionKey | null;
  roleCategory: string | null;
  title: string;
  description: string;
  paymentMethods: string[];
  paymentAmounts: string;
  paymentAgreement: string;
  referenceUrls: string[];
  referenceNames: string[];
  selectedPostId: string | null;
  timer: ReturnType<typeof setTimeout>;
}

export type PostSessionResult =
  | { ok: true; session: PostSession }
  | { ok: false; reason: "expired" | "wrong_user" };

const sessions = new Map<string, PostSession>();
const activeSessionIds = new Map<string, string>();

function clearPostSession(sessionId: string): void {
  const session = sessions.get(sessionId);
  if (!session) return;
  clearTimeout(session.timer);
  sessions.delete(sessionId);
  if (activeSessionIds.get(session.userId) === sessionId) {
    activeSessionIds.delete(session.userId);
  }
}

function refreshPostSession(session: PostSession): void {
  clearTimeout(session.timer);
  session.timer = setTimeout(
    () => clearPostSession(session.id),
    postSessionTimeoutMs,
  );
  session.timer.unref?.();
}

export function createPostSession(userId: string, guildId: string): PostSession {
  const previousSessionId = activeSessionIds.get(userId);
  if (previousSessionId) clearPostSession(previousSessionId);

  const session: PostSession = {
    id: randomUUID(),
    userId,
    guildId,
    section: null,
    roleCategory: null,
    title: "",
    description: "",
    paymentMethods: [],
    paymentAmounts: "",
    paymentAgreement: "",
    referenceUrls: [],
    referenceNames: [],
    selectedPostId: null,
    timer: setTimeout(() => undefined, postSessionTimeoutMs),
  };
  sessions.set(session.id, session);
  activeSessionIds.set(userId, session.id);
  refreshPostSession(session);
  return session;
}

export function getPostSession(
  sessionId: string,
  userId: string,
): PostSessionResult {
  const session = sessions.get(sessionId);
  if (!session) return { ok: false, reason: "expired" };
  if (session.userId !== userId) return { ok: false, reason: "wrong_user" };
  refreshPostSession(session);
  return { ok: true, session };
}

export function finishPostSession(sessionId: string): void {
  clearPostSession(sessionId);
}

export function buildPostIntro(sessionId: string) {
  return {
    embeds: [
      createEmbed("primary")
        .setAuthor({ name: "DEVHUB  /  MARKETPLACE" })
        .setTitle("Posting in DevHub")
        .setDescription(
          "The DevHub `/post` command is the gateway to safe, easy, and efficient business deals for Roblox developers.\n\n" +
            "**How it works**\n" +
            "1. Choose a section: looking for developers, offering your services, selling creations, advertising, or seeking investment.\n" +
            "2. Complete the post form in this DM and show off your best work.\n" +
            "3. Submit your post for approval and wait for the team to review it.\n" +
            "4. Once approved, people can reach out to you—or browse other posts and contact their authors.\n\n" +
            "Please follow the server's marketplace rules. If you encounter a suspected scammer, report them through ModMail. For help or suggestions, contact us in **#server-support**.\n\n" +
            "**Choose an action to get started.**",
        )
        .setFooter({ text: "Marketplace posts are reviewed before publication." }),
    ],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`post:create:${sessionId}`)
          .setLabel("Create new post")
          .setEmoji("📝")
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`post:repost:${sessionId}`)
          .setLabel("Repost")
          .setEmoji("🔁")
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`post:delete:${sessionId}`)
          .setLabel("Delete a post")
          .setEmoji("🗑️")
          .setStyle(ButtonStyle.Danger),
      ),
    ],
    allowedMentions: { parse: [] as const },
  };
}

export function buildSectionPrompt(sessionId: string) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`post:section:${sessionId}`)
    .setPlaceholder("Choose the section for your post")
    .addOptions(
      postSections.map((section) => ({
        label: section.label,
        value: section.value,
        description: section.description,
      })),
    );
  return {
    embeds: [
      createEmbed("primary")
        .setAuthor({ name: "DEVHUB  /  NEW POST" })
        .setTitle("01  ·  Choose a section")
        .setDescription(
          "Where does your post belong? Your choice determines how it is categorized for review and browsing.",
        )
        .setFooter({ text: "You can cancel at any time." }),
    ],
    components: [
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu),
      buildBackAndCancelRow(sessionId),
    ],
  };
}

export function buildRolePrompt(
  sessionId: string,
  roles: readonly { value: string; label: string; description?: string }[],
  kind: "hiring" | "for_hire",
) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`post:role:${sessionId}`)
    .setPlaceholder(
      kind === "hiring"
        ? "Choose the role you are looking to hire"
        : "Choose the service you are offering",
    )
    .addOptions(
      roles.slice(0, 25).map((role) => ({
        label: role.label.slice(0, 100),
        value: role.value,
        description: role.description?.slice(0, 100),
      })),
    );
  return {
    embeds: [
      createEmbed("primary")
        .setAuthor({ name: "DEVHUB  /  NEW POST" })
        .setTitle(kind === "hiring" ? "02  ·  Who are you hiring?" : "02  ·  What do you offer?")
        .setDescription(
          kind === "hiring"
            ? "Choose the discipline you need for this project."
            : "Only roles currently assigned to you are available here.",
        )
        .setFooter({ text: "Select one role to continue." }),
    ],
    components: [
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu),
      buildBackAndCancelRow(sessionId),
    ],
  };
}

export function getForHireRoles(roleIds: ReadonlySet<string>) {
  return applicationRoleTracks
    .filter((track) =>
      track.tierRoleIds.some((roleId) => roleId !== null && roleIds.has(roleId)),
    )
    .map((track) => ({
      value: track.key,
      label: track.label,
      description: `Offer your ${track.label} services.`,
    }));
}

export function buildPostDetailsModal(sessionId: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`post:details-submit:${sessionId}`)
    .setTitle("Post details")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("title")
          .setLabel("Short, catchy title (under 64 characters)")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(63),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("description")
          .setLabel("Description (at least 200 characters)")
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder(
            "Describe the work, team, skills, time commitment, and deliverables. Exclude pricing.",
          )
          .setRequired(true)
          .setMinLength(200)
          .setMaxLength(3000),
      ),
    );
}

export function buildPaymentMethodsPrompt(sessionId: string) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`post:payment-methods:${sessionId}`)
    .setPlaceholder("Choose up to four payment methods")
    .setMinValues(1)
    .setMaxValues(4)
    .addOptions(
      postPaymentMethods.map((method) => ({
        label: method.label,
        value: method.value,
      })),
    );
  return {
    embeds: [
      createEmbed("primary")
        .setAuthor({ name: "DEVHUB  /  NEW POST" })
        .setTitle("04  ·  Payment methods")
        .setDescription(
          "Choose the methods you accept. Select **one to four**; you will enter an amount or rate for each next.",
        )
        .setFooter({ text: "Be specific when listing payment ranges." }),
    ],
    components: [
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu),
      buildBackAndCancelRow(sessionId),
    ],
  };
}

export function buildPaymentAmountsModal(
  sessionId: string,
  selectedMethods: readonly string[],
): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(`post:amounts-submit:${sessionId}`)
    .setTitle("Amounts and rates");
  const inputs = selectedMethods.slice(0, 4).map((value, index) => {
    const method = postPaymentMethods.find((item) => item.value === value);
    return new TextInputBuilder()
      .setCustomId(`amount_${index}`)
      .setLabel(`${method?.label ?? "Payment"} amount / rate`.slice(0, 45))
      .setPlaceholder("e.g. 5,000-8,000 Robux or $50 per task")
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(200);
  });
  modal.addComponents(
    ...inputs.map((input) =>
      new ActionRowBuilder<TextInputBuilder>().addComponents(input),
    ),
  );
  return modal;
}

export function buildPaymentAgreementPrompt(sessionId: string) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`post:payment-agreement:${sessionId}`)
    .setPlaceholder("Choose a payment agreement")
    .addOptions(
      postPaymentAgreements.map((agreement) => ({
        label: agreement.label,
        value: agreement.value,
      })),
    );
  return {
    embeds: [
      createEmbed("primary")
        .setAuthor({ name: "DEVHUB  /  NEW POST" })
        .setTitle("05  ·  Payment agreement")
        .setDescription("How should payment be arranged for this work?"),
    ],
    components: [
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu),
      buildBackAndCancelRow(sessionId),
    ],
  };
}

export function buildReferencesPrompt(sessionId: string) {
  return {
    embeds: [
      createEmbed("primary")
        .setAuthor({ name: "DEVHUB  /  NEW POST" })
        .setTitle("06  ·  Reference material")
        .setDescription(
          "Add up to **10** example images or useful links to make your post stand out. This step is optional. If you close the form, use the button below to open it again.",
        )
        .setFooter({ text: "You can also skip this step." }),
    ],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`post:references-open:${sessionId}`)
          .setLabel("Add references")
          .setEmoji("📎")
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`post:references-skip:${sessionId}`)
          .setLabel("Skip")
          .setStyle(ButtonStyle.Secondary),
      ),
      buildBackAndCancelRow(sessionId),
    ],
  };
}

export function buildReferencesModal(sessionId: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`post:references-submit:${sessionId}`)
    .setTitle("References (optional)")
    .addComponents(
      new LabelBuilder()
        .setLabel("Links (one HTTP/HTTPS URL per line)")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("links")
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(false)
            .setMaxLength(2000),
        ),
      new LabelBuilder()
        .setLabel("Attach images or files")
        .setFileUploadComponent(
          new FileUploadBuilder()
            .setCustomId("files")
            .setRequired(false)
            .setMinValues(0)
            .setMaxValues(10),
        ),
    );
}

export type PostEmbedData = Pick<
  MarketplacePost,
  | "id"
  | "authorId"
  | "category"
  | "roleCategory"
  | "title"
  | "budget"
  | "paymentTerms"
  | "description"
  | "paymentMethods"
  | "referenceUrls"
  | "referenceNames"
  | "status"
  | "createdAt"
> &
  Partial<Pick<MarketplacePost, "lastBumpedAt">>;

export function getSectionForPost(sectionKey: PostingSectionKey) {
  return postSections.find((section) => section.value === sectionKey);
}

export function getPostCategory(sectionKey: PostingSectionKey): MarketplaceCategory {
  return getSectionForPost(sectionKey)!.category;
}

export function getPostDataFromSession(
  session: PostSession,
  authorId: string,
  status: MarketplacePostStatus = "PENDING",
): Omit<PostEmbedData, "id" | "createdAt"> & { id: string; createdAt: Date } {
  const section = session.section
    ? getSectionForPost(session.section)
    : undefined;
  if (!section) throw new Error("Cannot build a post without a selected section.");
  return {
    id: "preview",
    authorId,
    category: section.category,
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
    status,
    createdAt: new Date(),
  };
}

const postCategoryLabels: Record<MarketplaceCategory, string> = {
  HIRING: "Looking for Devs",
  FOR_HIRE: "For Hire",
  ASSET: "Sell Creations",
  ROBLOX_ADVERTISING: "Roblox Advertising",
  INVESTMENT: "Looking for Investment",
};

const postStatusLabels: Record<MarketplacePostStatus, string> = {
  PENDING: "Pending staff approval",
  OPEN: "Approved · Open",
  FILLED: "Filled",
  CLOSED: "Closed",
  REJECTED: "Not approved",
};

export function buildPostEmbed(
  post: PostEmbedData,
  preview = false,
): EmbedBuilder {
  const statusLabel = preview ? "Preview · Not submitted" : postStatusLabels[post.status];
  const paymentMethods = post.paymentMethods.join(", ") || "Not specified";
  const embed = createEmbed(
    post.status === "PENDING"
      ? "warning"
      : post.status === "REJECTED"
        ? "danger"
        : "primary",
  )
    .setAuthor({ name: "DEVHUB  /  MARKETPLACE" })
    .setTitle(post.title)
    .setDescription(post.description)
    .addFields(
      { name: "Section", value: postCategoryLabels[post.category], inline: true },
      {
        name: "Category",
        value: post.roleCategory || "General",
        inline: true,
      },
      { name: "Status", value: statusLabel, inline: true },
      {
        name: "Payment methods",
        value: paymentMethods.slice(0, 1024),
        inline: true,
      },
      {
        name: "Amounts / rates",
        value: post.budget.slice(0, 1024),
        inline: true,
      },
      {
        name: "Payment agreement",
        value: post.paymentTerms.slice(0, 1024),
        inline: true,
      },
      {
        name: "Posted by",
        value: `<@${post.authorId}>`,
        inline: false,
      },
    )
    .setTimestamp(post.lastBumpedAt ?? post.createdAt)
    .setFooter({
      text: preview
        ? "Preview · Only you can see this until you submit"
        : `Post ID: ${post.id}`,
    });

  for (let index = 0; index < post.referenceUrls.length && index < 10; index += 1) {
    const url = post.referenceUrls[index]!;
    const name = post.referenceNames[index] ?? `Reference ${index + 1}`;
    embed.addFields({
      name: `📎 ${name.replace(/[\[\]]/g, "").slice(0, 240) || `Reference ${index + 1}`}`,
      value: url.length <= 1000 ? `<${url}>` : "Reference URL is too long to display.",
    });
  }
  return embed;
}

export function buildPostPreview(session: PostSession, authorId: string) {
  return {
    content: "## ⬆️ Here is the post we constructed for you. Is this good?",
    embeds: [buildPostEmbed(getPostDataFromSession(session, authorId), true)],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`post:submit:${session.id}`)
          .setLabel("Submit for approval")
          .setEmoji("📨")
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(`post:edit:${session.id}`)
          .setLabel("Edit post")
          .setEmoji("✏️")
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`post:cancel:${session.id}`)
          .setLabel("Cancel")
          .setEmoji("✖️")
          .setStyle(ButtonStyle.Danger),
      ),
    ],
  };
}

export function buildBackAndCancelRow(sessionId: string) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`post:menu:${sessionId}`)
      .setLabel("Back to menu")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`post:cancel:${sessionId}`)
      .setLabel("Cancel")
      .setStyle(ButtonStyle.Danger),
  );
}

export function buildPostListMenu(
  sessionId: string,
  action: "repost" | "delete",
  posts: readonly MarketplacePost[],
) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`post:${action}-select:${sessionId}`)
    .setPlaceholder(
      action === "repost" ? "Choose a post to repost" : "Choose a post to delete",
    )
    .addOptions(
      posts.slice(0, 25).map((post) => ({
        label: post.title.slice(0, 100),
        value: post.id,
      description:
        action === "repost"
          ? `${postCategoryLabels[post.category]} · ${getRepostAvailability(post.lastBumpedAt)}`
          : `${postCategoryLabels[post.category]} · ${postStatusLabels[post.status]}`.slice(
              0,
              100,
            ),
      })),
    );
  return {
    embeds: [
      createEmbed(action === "delete" ? "warning" : "primary")
        .setAuthor({ name: "DEVHUB  /  MARKETPLACE" })
        .setTitle(action === "repost" ? "Repost a post" : "Delete a post")
        .setDescription(
          posts.length
            ? action === "repost"
              ? "Choose one of your approved posts. You will see a preview before it is reposted."
              : "Choose the post you want to delete. You will be asked to confirm before it is removed."
            : action === "repost"
              ? "You do not have any approved posts to repost yet."
              : "You do not have any posts to delete.",
        )
        .setFooter({ text: "Showing your 25 most recently updated posts." }),
    ],
    components: [
      ...(posts.length
        ? [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)]
        : []),
      buildBackAndCancelRow(sessionId),
    ],
  };
}

export function buildRepostCategoryPrompt(sessionId: string) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`post:repost-category:${sessionId}`)
    .setPlaceholder("Choose the type of approved post")
    .addOptions(
      postSections.map((section) => ({
        label: section.label,
        value: section.value,
        description: section.description,
      })),
    );
  return {
    embeds: [
      createEmbed("primary")
        .setAuthor({ name: "DEVHUB  /  MARKETPLACE" })
        .setTitle("Choose what to repost")
        .setDescription(
          "Select a section to see your approved posts. You will be able to review a preview before reposting.",
        )
        .setFooter({ text: `Reposts are limited to once every ${postRepostCooldownMs / 3_600_000} hours per post.` }),
    ],
    components: [
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu),
      buildBackAndCancelRow(sessionId),
    ],
  };
}

function getRepostAvailability(lastBumpedAt: Date): string {
  const remainingMs = Math.max(
    0,
    postRepostCooldownMs - (Date.now() - lastBumpedAt.getTime()),
  );
  if (remainingMs === 0) return "Ready to repost";
  const totalMinutes = Math.ceil(remainingMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `Available in ${hours > 0 ? `${hours}h ` : ""}${minutes}m`;
}

export function buildRepostPreview(sessionId: string, post: MarketplacePost) {
  const remainingMs = Math.max(
    0,
    postRepostCooldownMs - (Date.now() - post.lastBumpedAt.getTime()),
  );
  const embed = buildPostEmbed(post).addFields({
    name: "Repost availability",
    value:
      remainingMs === 0
        ? "Ready to repost now."
        : `You can repost this in **${getRepostAvailability(post.lastBumpedAt).replace("Available in ", "")}**.`,
    inline: false,
  });
  return {
    content: "## Preview · Confirm before reposting",
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`post:repost-confirm:${sessionId}:${post.id}`)
          .setLabel("Repost now")
          .setEmoji("🔁")
          .setStyle(ButtonStyle.Success)
          .setDisabled(remainingMs > 0),
        new ButtonBuilder()
          .setCustomId(`post:repost-category-back:${sessionId}`)
          .setLabel("Choose another")
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`post:cancel:${sessionId}`)
          .setLabel("Cancel")
          .setStyle(ButtonStyle.Danger),
      ),
    ],
  };
}

export function buildPostReviewComponents(postId: string) {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`post-review:approve:${postId}`)
        .setLabel("Approve")
        .setEmoji("✅")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`post-review:reject:${postId}`)
        .setLabel("Reject")
        .setEmoji("✖️")
        .setStyle(ButtonStyle.Danger),
    ),
  ];
}

export function buildDeleteConfirmation(sessionId: string, post: MarketplacePost) {
  return {
    embeds: [
      createEmbed("danger")
        .setAuthor({ name: "DEVHUB  /  MARKETPLACE" })
        .setTitle("Confirm post deletion")
        .setDescription(`Are you sure you want to permanently delete **${post.title}**?`)
        .setFooter({ text: `Post ID: ${post.id}` }),
    ],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`post:delete-confirm:${sessionId}:${post.id}`)
          .setLabel("Delete permanently")
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(`post:delete-back:${sessionId}`)
          .setLabel("Go back")
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
  };
}

export function parseReferenceLinks(input: string): string[] | null {
  const urls = input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (urls.some((value) => {
    if (value.length > 1000) return true;
    try {
      const url = new URL(value);
      return url.protocol !== "http:" && url.protocol !== "https:";
    } catch {
      return true;
    }
  })) {
    return null;
  }
  return [...new Set(urls)];
}

export function isPostSectionKey(value: string): value is PostingSectionKey {
  return postSections.some((section) => section.value === value);
}

export function findRoleLabel(value: string, category: MarketplaceCategory): string | null {
  if (category === "HIRING") {
    return hiringRoleOptions.find((role) => role.value === value)?.label ?? null;
  }
  if (category === "FOR_HIRE") {
    return applicationRoleTracks.find((track) => track.key === value)?.label ?? null;
  }
  return value;
}
