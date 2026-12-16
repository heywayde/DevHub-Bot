import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import {
  clearGuildConfigField,
  getGuildConfig,
  getModmailCategories,
  getModmailConfig,
  updateModmailCategory,
  updateGuildConfig,
  type GuildConfigField,
  type GuildConfigValues,
} from "../guild/config.js";
import { createEmbed } from "../embeds/theme.js";
import { modmailDefaults } from "../config/modmail.js";
import type { BotCommand } from "../types.js";

const settingNames = [
  "marketplace-channel",
  "marketplace-hiring-channel",
  "marketplace-for-hire-channel",
  "marketplace-assets-channel",
  "scam-review-channel",
  "modmail-category",
  "modmail-log-channel",
  "modmail-ping-roles",
  "moderation-log-channel",
  "moderator-role",
  "verified-role",
  "client-role",
  "developer-role",
] as const;

const commandData = new SlashCommandBuilder()
  .setName("setup")
  .setDescription("Configure DevHub channels and roles for this server.")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand((subcommand) =>
    subcommand
      .setName("channels")
      .setDescription("Set one or more channels used by DevHub.")
      .addChannelOption((option) =>
        option
          .setName("marketplace")
          .setDescription("Channel for marketplace posts.")
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      )
      .addChannelOption((option) =>
        option
          .setName("marketplace-hiring")
          .setDescription("Channel for hiring listings.")
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      )
      .addChannelOption((option) =>
        option
          .setName("marketplace-for-hire")
          .setDescription("Channel for for-hire listings.")
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      )
      .addChannelOption((option) =>
        option
          .setName("marketplace-assets")
          .setDescription("Channel for asset listings.")
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      )
      .addChannelOption((option) =>
        option
          .setName("scam-review")
          .setDescription("Staff-only channel for scam report review cards.")
          .addChannelTypes(ChannelType.GuildText),
      )
      .addChannelOption((option) =>
        option
          .setName("modmail-category")
          .setDescription("Category where modmail channels will be created.")
          .addChannelTypes(ChannelType.GuildCategory),
      )
      .addChannelOption((option) =>
        option
          .setName("modmail-logs")
          .setDescription("Channel for modmail transcripts and updates.")
          .addChannelTypes(ChannelType.GuildText),
      )
      .addChannelOption((option) =>
        option
          .setName("moderation-logs")
          .setDescription("Channel for moderation logs.")
          .addChannelTypes(ChannelType.GuildText),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("roles")
      .setDescription("Set one or more roles used by DevHub.")
      .addRoleOption((option) =>
        option.setName("moderator").setDescription("Server moderator role."),
      )
      .addRoleOption((option) =>
        option.setName("verified").setDescription("Verified member role."),
      )
      .addRoleOption((option) =>
        option.setName("client").setDescription("Client role."),
      )
      .addRoleOption((option) =>
        option.setName("developer").setDescription("Developer role."),
      )
      .addRoleOption((option) =>
        option
          .setName("modmail-ping")
          .setDescription("First role to notify for new Modmail tickets."),
      )
      .addRoleOption((option) =>
        option.setName("modmail-ping-2").setDescription("Another Modmail notification role."),
      )
      .addRoleOption((option) =>
        option.setName("modmail-ping-3").setDescription("Another Modmail notification role."),
      )
      .addRoleOption((option) =>
        option.setName("modmail-ping-4").setDescription("Another Modmail notification role."),
      )
      .addRoleOption((option) =>
        option.setName("modmail-ping-5").setDescription("Another Modmail notification role."),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("modmail")
      .setDescription("Configure a Modmail category's thread channel and support role.")
      .addStringOption((option) =>
        option
          .setName("category")
          .setDescription("The Modmail category to configure.")
          .setRequired(true)
          .addChoices(
            ...modmailDefaults.categories.map((category) => ({
              name: category.label,
              value: category.key,
            })),
          ),
      )
      .addChannelOption((option) =>
        option
          .setName("channel")
          .setDescription("Staff-only text channel where tickets are created as threads.")
          .setRequired(true)
          .addChannelTypes(ChannelType.GuildText),
      )
      .addRoleOption((option) =>
        option
          .setName("support-role")
          .setDescription("Role allowed to view, claim, and reply to these tickets.")
          .setRequired(true),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand.setName("show").setDescription("Show the current server configuration."),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("clear")
      .setDescription("Reset a saved setting to its config.json default.")
      .addStringOption((option) =>
        option
          .setName("setting")
          .setDescription("The configuration value to clear.")
          .setRequired(true)
          .addChoices(...settingNames.map((name) => ({ name, value: name }))),
      ),
  );

function configuredValue(
  value: string | null,
  isRole = false,
): string {
  if (!value) return "Not configured";
  if (isRole) return `<@&${value}>`;
  return `<#${value}>`;
}

function configuredRoles(roleIds: string[]): string {
  return roleIds.length
    ? roleIds.map((id) => `<@&${id}>`).join(", ")
    : "Not configured";
}

async function setup(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inGuild()) {
    await interaction.reply({
      content: "This command can only be used in a server.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({
      content: "You need the Manage Server permission to configure DevHub.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const subcommand = interaction.options.getSubcommand();
  const guildId = interaction.guildId;

  if (subcommand === "channels") {
    const values: GuildConfigValues = {};
    const marketplace = interaction.options.getChannel("marketplace");
    const marketplaceHiring = interaction.options.getChannel("marketplace-hiring");
    const marketplaceForHire = interaction.options.getChannel("marketplace-for-hire");
    const marketplaceAssets = interaction.options.getChannel("marketplace-assets");
    const scamReview = interaction.options.getChannel("scam-review");
    const modmailCategory = interaction.options.getChannel("modmail-category");
    const modmailLogs = interaction.options.getChannel("modmail-logs");
    const moderationLogs = interaction.options.getChannel("moderation-logs");
    if (marketplace) values.marketplaceChannelId = marketplace.id;
    if (marketplaceHiring) values.marketplaceHiringChannelId = marketplaceHiring.id;
    if (marketplaceForHire) values.marketplaceForHireChannelId = marketplaceForHire.id;
    if (marketplaceAssets) values.marketplaceAssetChannelId = marketplaceAssets.id;
    if (scamReview) values.scamReviewChannelId = scamReview.id;
    if (modmailCategory) values.modmailCategoryId = modmailCategory.id;
    if (modmailLogs) values.modmailLogChannelId = modmailLogs.id;
    if (moderationLogs) values.moderationLogChannelId = moderationLogs.id;

    if (Object.keys(values).length === 0) {
      await interaction.reply({
        content: "Choose at least one channel to update.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await updateGuildConfig(guildId, values);
    await interaction.reply({
      content: "Channel configuration saved.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (subcommand === "roles") {
    const values: GuildConfigValues = {};
    const moderator = interaction.options.getRole("moderator");
    const verified = interaction.options.getRole("verified");
    const client = interaction.options.getRole("client");
    const developer = interaction.options.getRole("developer");
    const modmailPingRoles = [
      "modmail-ping",
      "modmail-ping-2",
      "modmail-ping-3",
      "modmail-ping-4",
      "modmail-ping-5",
    ]
      .map((name) => interaction.options.getRole(name)?.id)
      .filter((id): id is string => Boolean(id));
    if (moderator) values.moderatorRoleId = moderator.id;
    if (verified) values.verifiedRoleId = verified.id;
    if (client) values.clientRoleId = client.id;
    if (developer) values.developerRoleId = developer.id;
    if (modmailPingRoles.length) {
      values.modmailPingRoleIds = [...new Set(modmailPingRoles)];
    }

    if (Object.keys(values).length === 0) {
      await interaction.reply({
        content: "Choose at least one role to update.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await updateGuildConfig(guildId, values);
    await interaction.reply({
      content: "Role configuration saved.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (subcommand === "modmail") {
    const categoryKey = interaction.options.getString("category", true);
    const channel = interaction.options.getChannel("channel", true);
    const supportRole = interaction.options.getRole("support-role", true);
    await updateModmailCategory(guildId, categoryKey, channel.id, supportRole.id);
    await interaction.reply({
      content: `Configured the ${categoryKey} Modmail channel and support role.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (subcommand === "clear") {
    const setting = interaction.options.getString("setting", true);
    const fieldBySetting: Record<string, GuildConfigField> = {
      "marketplace-channel": "marketplaceChannelId",
      "marketplace-hiring-channel": "marketplaceHiringChannelId",
      "marketplace-for-hire-channel": "marketplaceForHireChannelId",
      "marketplace-assets-channel": "marketplaceAssetChannelId",
      "scam-review-channel": "scamReviewChannelId",
      "modmail-category": "modmailCategoryId",
      "modmail-log-channel": "modmailLogChannelId",
      "modmail-ping-roles": "modmailPingRoleIds",
      "moderation-log-channel": "moderationLogChannelId",
      "moderator-role": "moderatorRoleId",
      "verified-role": "verifiedRoleId",
      "client-role": "clientRoleId",
      "developer-role": "developerRoleId",
    };
    const field = fieldBySetting[setting];
    if (!field) throw new Error(`Unknown setup setting: ${setting}`);
    await clearGuildConfigField(guildId, field);
    await interaction.reply({
      content: `Reset ${setting} to its config.json default.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const config = await getGuildConfig(guildId);
  const [modmailConfig, modmailCategories] = await Promise.all([
    getModmailConfig(guildId),
    getModmailCategories(guildId),
  ]);
  if (
    !config &&
    !modmailConfig.categoryId &&
    !modmailConfig.logChannelId &&
    !modmailConfig.pingRoleIds.length &&
    !modmailConfig.moderatorRoleId &&
    !modmailCategories.some((category) => category.channelId || category.supportRoleId)
  ) {
    await interaction.reply({
      content: "No DevHub settings have been saved for this server yet.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const lines = [
    `Marketplace: ${configuredValue(config?.marketplaceChannelId ?? null)}`,
    `Marketplace hiring: ${configuredValue(config?.marketplaceHiringChannelId ?? null)}`,
    `Marketplace for hire: ${configuredValue(config?.marketplaceForHireChannelId ?? null)}`,
    `Marketplace assets: ${configuredValue(config?.marketplaceAssetChannelId ?? null)}`,
    `Scam report review: ${configuredValue(config?.scamReviewChannelId ?? null)}`,
    `Modmail category: ${configuredValue(modmailConfig.categoryId)}`,
    `Modmail logs: ${configuredValue(modmailConfig.logChannelId)}`,
    `Modmail ping roles: ${configuredRoles(modmailConfig.pingRoleIds)}`,
    ...modmailCategories.map(
      (category) =>
        `${category.emoji} ${category.label}: ${configuredValue(category.channelId)} / ${configuredValue(category.supportRoleId, true)}`,
    ),
    `Moderation logs: ${configuredValue(config?.moderationLogChannelId ?? null)}`,
    `Moderator role: ${configuredValue(modmailConfig.moderatorRoleId, true)}`,
    `Verified role: ${configuredValue(config?.verifiedRoleId ?? null, true)}`,
    `Client role: ${configuredValue(config?.clientRoleId ?? null, true)}`,
    `Developer role: ${configuredValue(config?.developerRoleId ?? null, true)}`,
  ];
  await interaction.reply({
    embeds: [createEmbed("primary", { title: "DevHub server setup", description: lines.join("\n") })],
    flags: MessageFlags.Ephemeral,
  });
}

export const command: BotCommand = {
  data: commandData,
  execute: setup,
};
