import {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ChatInputCommandInteraction,
} from "discord.js";
import {
  createLogger,
  requireEnv,
  type BotCommand,
} from "@devhub/shared";
import {
  bumpListing,
  closeListing,
  toMarketplaceCategory,
} from "../../utils/marketplace.js";

const logger = createLogger("MARKETPLACE");

function createListingModal(category: string): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(`marketplace:create:${category}`)
    .setTitle("Create a Marketplace Listing");
  const inputs = [
    new TextInputBuilder()
      .setCustomId("title")
      .setLabel("Listing title")
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(100),
    new TextInputBuilder()
      .setCustomId("budget")
      .setLabel("Budget / rate")
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(200),
    new TextInputBuilder()
      .setCustomId("payment_terms")
      .setLabel("Payment terms")
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(300),
    new TextInputBuilder()
      .setCustomId("description")
      .setLabel("Detailed description")
      .setStyle(TextInputStyle.Paragraph)
      .setRequired(true)
      .setMaxLength(3500),
  ];
  modal.addComponents(
    ...inputs.map((input) =>
      new ActionRowBuilder<TextInputBuilder>().addComponents(input),
    ),
  );
  return modal;
}

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("listing")
    .setDescription("Create and manage DevHub Marketplace listings.")
    .setDefaultMemberPermissions(PermissionFlagsBits.SendMessages)
    .addSubcommand((subcommand) =>
      subcommand
        .setName("create")
        .setDescription("Create a listing using a form.")
        .addStringOption((option) =>
          option
            .setName("category")
            .setDescription("Type of marketplace listing.")
            .setRequired(true)
            .addChoices(
              { name: "Hiring", value: "hiring" },
              { name: "For Hire", value: "for_hire" },
              { name: "Asset", value: "asset" },
            ),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("bump")
        .setDescription("Refresh one of your open listings.")
        .addStringOption((option) =>
          option
            .setName("listing_id")
            .setDescription("Listing ID shown in the post footer.")
            .setRequired(true)
            .setMaxLength(30),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("close")
        .setDescription("Mark a listing filled or closed.")
        .addStringOption((option) =>
          option
            .setName("listing_id")
            .setDescription("Listing ID shown in the post footer.")
            .setRequired(true)
            .setMaxLength(30),
        )
        .addStringOption((option) =>
          option
            .setName("status")
            .setDescription("Final listing status.")
            .setRequired(true)
            .addChoices(
              { name: "Filled", value: "FILLED" },
              { name: "Closed", value: "CLOSED" },
            ),
        ),
    ),
  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.inGuild() || !interaction.guild) {
      await interaction.reply({
        content: "Marketplace listings can only be used in a server.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const subcommand = interaction.options.getSubcommand();
    if (subcommand === "create") {
      if (interaction.guildId !== requireEnv("SUPPORT_GUILD_ID")) {
        await interaction.reply({
          content: "New Marketplace posts can only be submitted from the DevHub support server.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      const categoryInput = interaction.options.getString("category", true);
      const category = toMarketplaceCategory(categoryInput);
      if (!category) {
        await interaction.reply({
          content: "That listing category is not supported.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await interaction.showModal(createListingModal(categoryInput));
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const listingId = interaction.options.getString("listing_id", true).trim();
    let result;
    if (subcommand === "bump") {
      result = await bumpListing(interaction.guild, interaction.user.id, listingId);
    } else {
      const status = interaction.options.getString("status", true);
      if (status !== "FILLED" && status !== "CLOSED") {
        await interaction.editReply({ content: "That listing status is invalid." });
        return;
      }
      result = await closeListing(
        interaction.guild,
        interaction.user.id,
        listingId,
        status,
      );
    }
    if (!result.ok) logger.info("Marketplace listing action rejected.", {
      guildId: interaction.guildId,
      listingId,
      action: subcommand,
      userId: interaction.user.id,
    });
    await interaction.editReply({ content: result.message });
  },
};
