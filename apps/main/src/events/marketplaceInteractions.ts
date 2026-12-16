import { Events } from "discord.js";
import {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import {
  createLogger,
  prisma,
  requireEnv,
  type BotEventModule,
} from "@devhub/shared";
import {
  handleListingButton,
  toMarketplaceCategory,
} from "../utils/marketplace.js";
import { createPostForApproval } from "../utils/post-approval.js";
import {
  isValidEvidenceUrl,
  reviewScamReport,
  submitScamReport,
  updateScamReviewCard,
} from "../utils/scam-reports.js";

const logger = createLogger("MARKETPLACE");

function listingReportModal(listingId: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`marketplace:report-submit:${listingId}`)
    .setTitle("Report this listing")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("summary")
          .setLabel("What is the concern?")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(300),
      ),
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("evidence_url")
          .setLabel("Evidence URL")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
          .setMaxLength(512),
      ),
    );
}

async function submitListingModal(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.editReply({
      content: "Listings can only be published from a server.",
    });
    return;
  }
  if (interaction.guildId !== requireEnv("SUPPORT_GUILD_ID")) {
    await interaction.editReply({
      content: "New Marketplace posts can only be submitted from the DevHub support server.",
    });
    return;
  }
  const [, , categoryValue] = interaction.customId.split(":");
  const category = toMarketplaceCategory(categoryValue ?? "");
  if (!category) {
    await interaction.editReply({ content: "That listing category is invalid." });
    return;
  }
  const title = interaction.fields.getTextInputValue("title").trim();
  const budget = interaction.fields.getTextInputValue("budget").trim();
  const paymentTerms = interaction.fields
    .getTextInputValue("payment_terms")
    .trim();
  const description = interaction.fields
    .getTextInputValue("description")
    .trim();
  if (!title || !budget || !paymentTerms || !description) {
    await interaction.editReply({
      content: "All listing fields must contain non-whitespace text.",
    });
    return;
  }

  const { post, reviewChannel } = await createPostForApproval(interaction.guild, {
      guildId: interaction.guildId,
      authorId: interaction.user.id,
      category,
      title,
      budget,
      paymentTerms,
      description,
  });

  await interaction.editReply({
    content: `Your listing was submitted for approval in <#${reviewChannel.id}>. Post ID: \`${post.id}\`.`,
  });
}

async function showListingReportModal(
  interaction: ButtonInteraction,
  listingId: string,
): Promise<void> {
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({
      content: "Listings can only be reported from a server.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  await interaction.showModal(listingReportModal(listingId));
}

async function submitListingReport(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.editReply({
      content: "Scam reports can only be submitted from a server.",
    });
    return;
  }
  const listingId = interaction.customId.split(":")[2];
  if (!listingId) {
    await interaction.editReply({ content: "This listing report is invalid." });
    return;
  }
  const listing = await prisma.marketplacePost.findFirst({
    where: { id: listingId, guildId: interaction.guildId! },
    select: { id: true, authorId: true },
  });
  if (!listing) {
    await interaction.editReply({ content: "The reported listing no longer exists." });
    return;
  }

  const summary = interaction.fields.getTextInputValue("summary").trim();
  const evidenceUrl = interaction.fields
    .getTextInputValue("evidence_url")
    .trim();
  if (!summary) {
    await interaction.editReply({ content: "Please describe the concern." });
    return;
  }
  if (!isValidEvidenceUrl(evidenceUrl)) {
    await interaction.editReply({
      content: "Evidence must be a valid HTTP or HTTPS URL no longer than 512 characters.",
    });
    return;
  }

  const result = await submitScamReport({
    guild: interaction.guild,
    targetUserId: listing.authorId,
    reporterId: interaction.user.id,
    summary,
    evidenceUrl,
    sourceListingId: listing.id,
  });
  await interaction.editReply({
    content: result.ok
      ? `Listing report submitted for staff review. Report ID: \`${result.record.id}\`.`
      : result.message,
  });
}

async function handleScamReviewButton(
  interaction: ButtonInteraction,
): Promise<void> {
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({
      content: "Scam reports can only be reviewed in a server.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const [, action, reportId] = interaction.customId.split(":");
  if (
    !reportId ||
    (action !== "verify" && action !== "dismiss") ||
    !interaction.channelId
  ) {
    await interaction.editReply({ content: "This review action is invalid." });
    return;
  }
  const result = await reviewScamReport(
    interaction.guild,
    interaction.user.id,
    reportId,
    action === "verify" ? "VERIFIED" : "DISMISSED",
    {
      messageId: interaction.message.id,
      channelId: interaction.channelId,
    },
  );
  if (!result.ok) {
    await interaction.editReply({ content: result.message });
    return;
  }

  const updateWarning = await updateScamReviewCard(
    result.record,
    interaction.message.id,
    interaction.channelId,
    (payload) => interaction.message.edit(payload),
  );
  await interaction.editReply({
    content: updateWarning ?? `Report ${action === "verify" ? "verified" : "dismissed"}.`,
  });
}

export const event: BotEventModule = {
  register(client): void {
    client.on(Events.InteractionCreate, async (interaction) => {
      try {
        if (interaction.isButton()) {
          if (interaction.customId.startsWith("marketplace:bump:") ||
              interaction.customId.startsWith("marketplace:close:")) {
            await handleListingButton(interaction);
            return;
          }
          if (interaction.customId.startsWith("marketplace:report:")) {
            const listingId = interaction.customId.split(":")[2];
            if (!listingId) {
              await interaction.reply({
                content: "This report action is invalid.",
                flags: MessageFlags.Ephemeral,
              });
              return;
            }
            await showListingReportModal(interaction, listingId);
            return;
          }
          if (interaction.customId.startsWith("scam-review:")) {
            await handleScamReviewButton(interaction);
            return;
          }
        }

        if (interaction.isModalSubmit()) {
          if (interaction.customId.startsWith("marketplace:create:")) {
            await submitListingModal(interaction);
            return;
          }
          if (interaction.customId.startsWith("marketplace:report-submit:")) {
            await submitListingReport(interaction);
          }
        }
      } catch (error) {
        logger.error("Marketplace interaction failed.", {
          error,
          guildId: interaction.guildId,
          userId: interaction.user.id,
          customId:
            "customId" in interaction ? interaction.customId : undefined,
        });
        const content = "Marketplace could not complete that action. Please try again.";
        try {
          if (interaction.isButton() || interaction.isModalSubmit()) {
            if (interaction.deferred || interaction.replied) {
              await interaction.editReply({ content });
            } else {
              await interaction.reply({
                content,
                flags: MessageFlags.Ephemeral,
              });
            }
          } else if (interaction.isStringSelectMenu()) {
            await interaction.reply({
              content,
              flags: MessageFlags.Ephemeral,
            });
          }
        } catch (replyError) {
          logger.error("Could not notify the user about a Marketplace interaction failure.", {
            error: replyError,
            guildId: interaction.guildId,
            userId: interaction.user.id,
          });
        }
      }
    });
  },
};
