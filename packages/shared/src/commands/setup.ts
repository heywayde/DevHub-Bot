import {
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import { prisma } from "../db/client.js";
import type { BotCommand } from "../types.js";

const settingNames = [
  "marketplace-channel",
  "modmail-category",
  "modmail-log-channel",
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
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand.setName("show").setDescription("Show the current server configuration."),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("clear")
      .setDescription("Clear a configured channel or role.")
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
    const fields = {
      marketplaceChannelId: interaction.options.getChannel("marketplace")?.id,
      modmailCategoryId: interaction.options.getChannel("modmail-category")?.id,
      modmailLogChannelId: interaction.options.getChannel("modmail-logs")?.id,
      moderationLogChannelId: interaction.options.getChannel("moderation-logs")?.id,
    };
    const update = Object.fromEntries(
      Object.entries(fields).filter(([, value]) => value !== undefined),
    );
    if (Object.keys(update).length === 0) {
      await interaction.reply({
        content: "Choose at least one channel to update.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await prisma.guildConfig.upsert({
      where: { guildId },
      create: { guildId, ...update },
      update,
    });
    await interaction.reply({
      content: "Channel configuration saved.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (subcommand === "roles") {
    const fields = {
      moderatorRoleId: interaction.options.getRole("moderator")?.id,
      verifiedRoleId: interaction.options.getRole("verified")?.id,
      clientRoleId: interaction.options.getRole("client")?.id,
      developerRoleId: interaction.options.getRole("developer")?.id,
    };
    const update = Object.fromEntries(
      Object.entries(fields).filter(([, value]) => value !== undefined),
    );
    if (Object.keys(update).length === 0) {
      await interaction.reply({
        content: "Choose at least one role to update.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await prisma.guildConfig.upsert({
      where: { guildId },
      create: { guildId, ...update },
      update,
    });
    await interaction.reply({
      content: "Role configuration saved.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (subcommand === "clear") {
    const setting = interaction.options.getString("setting", true);
    const fieldBySetting: Record<string, string> = {
      "marketplace-channel": "marketplaceChannelId",
      "modmail-category": "modmailCategoryId",
      "modmail-log-channel": "modmailLogChannelId",
      "moderation-log-channel": "moderationLogChannelId",
      "moderator-role": "moderatorRoleId",
      "verified-role": "verifiedRoleId",
      "client-role": "clientRoleId",
      "developer-role": "developerRoleId",
    };
    const field = fieldBySetting[setting];
    if (!field) throw new Error(`Unknown setup setting: ${setting}`);
    await prisma.guildConfig.upsert({
      where: { guildId },
      create: { guildId },
      update: { [field]: null },
    });
    await interaction.reply({
      content: `Cleared ${setting}.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const config = await prisma.guildConfig.findUnique({ where: { guildId } });
  if (!config) {
    await interaction.reply({
      content: "No DevHub settings have been saved for this server yet.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const lines = [
    `Marketplace: ${configuredValue(config.marketplaceChannelId)}`,
    `Modmail category: ${configuredValue(config.modmailCategoryId)}`,
    `Modmail logs: ${configuredValue(config.modmailLogChannelId)}`,
    `Moderation logs: ${configuredValue(config.moderationLogChannelId)}`,
    `Moderator role: ${configuredValue(config.moderatorRoleId, true)}`,
    `Verified role: ${configuredValue(config.verifiedRoleId, true)}`,
    `Client role: ${configuredValue(config.clientRoleId, true)}`,
    `Developer role: ${configuredValue(config.developerRoleId, true)}`,
  ];
  await interaction.reply({
    content: lines.join("\n"),
    flags: MessageFlags.Ephemeral,
  });
}

export const command: BotCommand = {
  data: commandData,
  execute: setup,
};
