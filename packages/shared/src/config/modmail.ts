import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { modmailLogger } from "../logger/index.js";

interface ModmailDefaults {
  categoryId: string | null;
  logChannelId: string | null;
  pingRoleIds: string[];
  moderatorRoleId: string | null;
  categories: ModmailCategoryDefinition[];
}

export interface ModmailIssueDefinition {
  key: string;
  label: string;
  emoji: string;
  description: string;
}

export interface ModmailCategoryDefinition {
  key: string;
  label: string;
  emoji: string;
  description: string;
  channelId: string | null;
  supportRoleId: string | null;
  issues: ModmailIssueDefinition[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidConfig(name: string, value: unknown, expected: string): never {
  const error = new Error(`config.json modmail.${name} must be ${expected}.`);
  modmailLogger.error(error.message, { setting: name, value });
  throw error;
}

function readOptionalId(value: unknown, name: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") {
    return invalidConfig(name, value, "a string or null");
  }

  const id = value.trim();
  return id || null;
}

function readRequiredString(value: unknown, name: string, maxLength = 100): string {
  if (typeof value !== "string" || !value.trim()) {
    return invalidConfig(name, value, "a non-empty string");
  }
  const result = value.trim();
  if (result.length > maxLength) {
    return invalidConfig(name, result, `a string of at most ${maxLength} characters`);
  }
  return result;
}

function readRoleIds(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  const values = Array.isArray(value) ? value : [value];
  const roleIds = values.map((roleId, index) => {
    if (typeof roleId !== "string" || !roleId.trim()) {
      return invalidConfig(
        `pingRoleIds[${index}]`,
        roleId,
        "a non-empty role ID string",
      );
    }
    return roleId.trim();
  });
  return [...new Set(roleIds)];
}

function readIssues(value: unknown, categoryKey: string): ModmailIssueDefinition[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 25) {
    return invalidConfig(`categories.${categoryKey}.issues`, value, "an array of 1 to 25 issues");
  }

  const issues = value.map((issue, index) => {
    const name = `categories.${categoryKey}.issues[${index}]`;
    if (!isRecord(issue)) return invalidConfig(name, issue, "an object");
    const key = readRequiredString(issue.key, `${name}.key`, 32);
    if (!/^[a-z0-9-]+$/.test(key)) {
      return invalidConfig(`${name}.key`, key, "a lowercase key using letters, numbers, and hyphens");
    }
    return {
      key,
      label: readRequiredString(issue.label, `${name}.label`),
      emoji: readRequiredString(issue.emoji, `${name}.emoji`),
      description: readRequiredString(issue.description, `${name}.description`),
    };
  });
  if (new Set(issues.map((issue) => issue.key)).size !== issues.length) {
    return invalidConfig(`categories.${categoryKey}.issues`, issues, "unique issue keys");
  }
  return issues;
}

function readCategories(value: unknown): ModmailCategoryDefinition[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 25) {
    return invalidConfig("categories", value, "an array of 1 to 25 categories");
  }

  const categories = value.map((category, index) => {
    const name = `categories[${index}]`;
    if (!isRecord(category)) return invalidConfig(name, category, "an object");
    const key = readRequiredString(category.key, `${name}.key`, 32);
    if (!/^[a-z0-9-]+$/.test(key)) {
      return invalidConfig(`${name}.key`, key, "a lowercase key using letters, numbers, and hyphens");
    }
    return {
      key,
      label: readRequiredString(category.label, `${name}.label`),
      emoji: readRequiredString(category.emoji, `${name}.emoji`),
      description: readRequiredString(category.description, `${name}.description`),
      channelId: readOptionalId(category.channelId, `${name}.channelId`),
      supportRoleId: readOptionalId(category.supportRoleId, `${name}.supportRoleId`),
      issues: readIssues(category.issues, key),
    };
  });
  if (new Set(categories.map((category) => category.key)).size !== categories.length) {
    return invalidConfig("categories", categories, "unique category keys");
  }
  return categories;
}

function loadModmailDefaults(): ModmailDefaults {
  const configUrl = new URL("../../../../config.json", import.meta.url);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(configUrl, "utf8"));
  } catch (error) {
    modmailLogger.error("Could not read or parse config.json.", {
      path: configUrl.pathname,
      error,
    });
    throw error;
  }
  if (!isRecord(parsed) || !isRecord(parsed.modmail)) {
    return invalidConfig("modmail", parsed, "an object");
  }

  const pingRoleIds = parsed.modmail.pingRoleIds ?? parsed.modmail.pingRoleId;
  return {
    categoryId: readOptionalId(parsed.modmail.categoryId, "categoryId"),
    logChannelId: readOptionalId(parsed.modmail.logChannelId, "logChannelId"),
    pingRoleIds: readRoleIds(pingRoleIds),
    moderatorRoleId: readOptionalId(
      parsed.modmail.moderatorRoleId,
      "moderatorRoleId",
    ),
    categories: readCategories(parsed.modmail.categories),
  };
}

export const modmailDefaults = loadModmailDefaults();
