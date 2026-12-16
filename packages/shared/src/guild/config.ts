import type { GuildConfig, ModmailCategoryConfig } from "@prisma/client";
import {
  modmailDefaults,
  type ModmailCategoryDefinition,
} from "../config/modmail.js";
import { prisma } from "../db/client.js";

export type GuildConfigField = keyof Pick<
  GuildConfig,
  | "marketplaceChannelId"
  | "marketplaceHiringChannelId"
  | "marketplaceForHireChannelId"
  | "marketplaceAssetChannelId"
  | "scamReviewChannelId"
  | "modmailCategoryId"
  | "modmailLogChannelId"
  | "modmailPingRoleIds"
  | "moderationLogChannelId"
  | "moderatorRoleId"
  | "verifiedRoleId"
  | "clientRoleId"
  | "developerRoleId"
>;

export type GuildConfigValues = Partial<Pick<GuildConfig, GuildConfigField>>;

export interface EffectiveModmailConfig {
  categoryId: string | null;
  logChannelId: string | null;
  pingRoleIds: string[];
  moderatorRoleId: string | null;
}

export interface EffectiveModmailCategory extends ModmailCategoryDefinition {
  channelId: string | null;
  supportRoleId: string | null;
}

export function getGuildConfig(guildId: string): Promise<GuildConfig | null> {
  return prisma.guildConfig.findUnique({ where: { guildId } });
}

export async function getModmailConfig(guildId: string): Promise<EffectiveModmailConfig> {
  const guildConfig = await getGuildConfig(guildId);
  const defaults =
    guildId === process.env.SUPPORT_GUILD_ID?.trim()
      ? modmailDefaults
      : {
          categoryId: null,
          logChannelId: null,
          pingRoleIds: [],
          moderatorRoleId: null,
        };

  return {
    categoryId: guildConfig?.modmailCategoryId ?? defaults.categoryId,
    logChannelId: guildConfig?.modmailLogChannelId ?? defaults.logChannelId,
    pingRoleIds:
      guildConfig?.modmailPingRoleIds.length
        ? guildConfig.modmailPingRoleIds
        : defaults.pingRoleIds,
    moderatorRoleId: guildConfig?.moderatorRoleId ?? defaults.moderatorRoleId,
  };
}

export async function getModmailCategories(
  guildId: string,
): Promise<EffectiveModmailCategory[]> {
  const saved = await prisma.modmailCategoryConfig.findMany({ where: { guildId } });
  const savedByKey = new Map(saved.map((category) => [category.categoryKey, category]));

  return modmailDefaults.categories.map((category) => {
    const override = savedByKey.get(category.key);
    const useDefaults = guildId === process.env.SUPPORT_GUILD_ID?.trim();
    return {
      ...category,
      channelId: override?.channelId ?? (useDefaults ? category.channelId : null),
      supportRoleId: override?.supportRoleId ?? (useDefaults ? category.supportRoleId : null),
    };
  });
}

export async function getModmailCategory(
  guildId: string,
  categoryKey: string,
): Promise<EffectiveModmailCategory | null> {
  const categories = await getModmailCategories(guildId);
  return categories.find((category) => category.key === categoryKey) ?? null;
}

export async function updateModmailCategory(
  guildId: string,
  categoryKey: string,
  channelId: string,
  supportRoleId: string,
): Promise<ModmailCategoryConfig> {
  if (!modmailDefaults.categories.some((category) => category.key === categoryKey)) {
    throw new Error(`Unknown Modmail category: ${categoryKey}`);
  }

  await getOrCreateGuildConfig(guildId);
  return prisma.modmailCategoryConfig.upsert({
    where: { guildId_categoryKey: { guildId, categoryKey } },
    create: { guildId, categoryKey, channelId, supportRoleId },
    update: { channelId, supportRoleId },
  });
}

export function getOrCreateGuildConfig(guildId: string): Promise<GuildConfig> {
  return prisma.guildConfig.upsert({
    where: { guildId },
    create: { guildId },
    update: {},
  });
}

export function updateGuildConfig(
  guildId: string,
  values: GuildConfigValues,
): Promise<GuildConfig> {
  if (Object.keys(values).length === 0) {
    throw new Error("At least one guild configuration value is required.");
  }

  return prisma.guildConfig.upsert({
    where: { guildId },
    create: { guildId, ...values },
    update: values,
  });
}

export function clearGuildConfigField(
  guildId: string,
  field: GuildConfigField,
): Promise<GuildConfig> {
  switch (field) {
    case "marketplaceChannelId":
      return updateGuildConfig(guildId, { marketplaceChannelId: null });
    case "marketplaceHiringChannelId":
      return updateGuildConfig(guildId, { marketplaceHiringChannelId: null });
    case "marketplaceForHireChannelId":
      return updateGuildConfig(guildId, { marketplaceForHireChannelId: null });
    case "marketplaceAssetChannelId":
      return updateGuildConfig(guildId, { marketplaceAssetChannelId: null });
    case "scamReviewChannelId":
      return updateGuildConfig(guildId, { scamReviewChannelId: null });
    case "modmailCategoryId":
      return updateGuildConfig(guildId, { modmailCategoryId: null });
    case "modmailLogChannelId":
      return updateGuildConfig(guildId, { modmailLogChannelId: null });
    case "modmailPingRoleIds":
      return updateGuildConfig(guildId, { modmailPingRoleIds: [] });
    case "moderationLogChannelId":
      return updateGuildConfig(guildId, { moderationLogChannelId: null });
    case "moderatorRoleId":
      return updateGuildConfig(guildId, { moderatorRoleId: null });
    case "verifiedRoleId":
      return updateGuildConfig(guildId, { verifiedRoleId: null });
    case "clientRoleId":
      return updateGuildConfig(guildId, { clientRoleId: null });
    case "developerRoleId":
      return updateGuildConfig(guildId, { developerRoleId: null });
  }
}
