import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { createLogger } from "@devhub/shared";

const logger = createLogger("MARKETPLACE");

interface PostingSettings {
  reviewChannelId: string;
  approverRoleIds: string[];
  repostCooldownHours: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidPostingConfig(setting: string, value: unknown, expected: string): never {
  const error = new Error(`config.json posting.${setting} must be ${expected}.`);
  logger.error(error.message, { setting, value });
  throw error;
}

function readSnowflake(value: unknown, setting: string): string {
  if (typeof value !== "string" || !/^\d{17,20}$/.test(value.trim())) {
    return invalidPostingConfig(setting, value, "a Discord ID");
  }
  return value.trim();
}

function loadPostingSettings(): PostingSettings {
  const configUrl = new URL("../../../../config.json", import.meta.url);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(configUrl, "utf8"));
  } catch (error) {
    logger.error("Could not read or parse config.json.", {
      path: configUrl.pathname,
      error,
    });
    throw error;
  }
  if (!isRecord(parsed) || !isRecord(parsed.posting)) {
    return invalidPostingConfig("posting", parsed, "an object");
  }

  const reviewChannelId = readSnowflake(
    parsed.posting.reviewChannelId,
    "reviewChannelId",
  );
  const roleIds = parsed.posting.approverRoleIds;
  if (!Array.isArray(roleIds) || roleIds.length < 1 || roleIds.length > 25) {
    return invalidPostingConfig("approverRoleIds", roleIds, "an array of 1 to 25 role IDs");
  }
  const approverRoleIds = roleIds.map((roleId, index) =>
    readSnowflake(roleId, `approverRoleIds[${index}]`),
  );
  if (new Set(approverRoleIds).size !== approverRoleIds.length) {
    return invalidPostingConfig("approverRoleIds", roleIds, "unique role IDs");
  }

  const repostCooldownHours = parsed.posting.repostCooldownHours;
  if (
    typeof repostCooldownHours !== "number" ||
    !Number.isInteger(repostCooldownHours) ||
    repostCooldownHours < 1 ||
    repostCooldownHours > 87600
  ) {
    return invalidPostingConfig(
      "repostCooldownHours",
      repostCooldownHours,
      "an integer between 1 and 87,600",
    );
  }

  return { reviewChannelId, approverRoleIds, repostCooldownHours };
}

const postingSettings = loadPostingSettings();

export const postReviewChannelId = postingSettings.reviewChannelId;
export const postApproverRoleIds = postingSettings.approverRoleIds;
export const postRepostCooldownHours = postingSettings.repostCooldownHours;
export const postRepostCooldownMs = postRepostCooldownHours * 60 * 60 * 1000;
export const postSessionTimeoutMs = 10 * 60 * 1000;

export const postSections = [
  {
    value: "looking_for_devs",
    label: "Looking for Devs",
    description: "Hire developers for your Roblox project.",
    category: "HIRING",
  },
  {
    value: "for_hire",
    label: "For Hire",
    description: "Offer your development services.",
    category: "FOR_HIRE",
  },
  {
    value: "sell_creations",
    label: "Sell Creations",
    description: "Sell pre-made Roblox assets or creations.",
    category: "ASSET",
  },
  {
    value: "roblox_advertising",
    label: "Roblox Advertising",
    description: "Promote your Roblox work or services.",
    category: "ROBLOX_ADVERTISING",
  },
  {
    value: "looking_for_investment",
    label: "Looking for Investment",
    description: "Seek investment for a project with momentum.",
    category: "INVESTMENT",
  },
] as const;

export type PostingSection = (typeof postSections)[number];
export type PostingSectionKey = PostingSection["value"];

export const hiringRoleOptions = [
  { value: "scripter", label: "Scripter" },
  { value: "builder", label: "Builder" },
  { value: "graphics", label: "Graphics" },
  { value: "ui", label: "UI" },
  { value: "programmer", label: "Programmer" },
] as const;

export const postPaymentMethods = [
  { value: "robux", label: "Robux" },
  { value: "paypal", label: "PayPal" },
  { value: "bank_transfer", label: "Bank Transfer" },
  { value: "crypto", label: "Crypto" },
  { value: "nitro", label: "Nitro" },
  { value: "cashapp", label: "Cash App" },
  { value: "venmo", label: "Venmo" },
  { value: "amazon_gift_card", label: "Amazon Gift Card" },
  { value: "google_play_gift_card", label: "Google Play Gift Card" },
  { value: "prepaid_card", label: "Prepaid Card" },
] as const;

export const postPaymentAgreements = [
  { value: "upfront", label: "100% upfront" },
  { value: "split", label: "50% upfront, 50% after completion" },
  { value: "completion", label: "100% after completion" },
  { value: "hourly", label: "Hourly rate" },
  { value: "per_task", label: "Per task" },
] as const;
