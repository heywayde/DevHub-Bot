import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { createLogger } from "@devhub/shared";

const logger = createLogger("APPLICATIONS");

export type ApplicationTier = 1 | 2 | 3;
export type ApplicationTierRoleIds = readonly [
  string | null,
  string | null,
  string | null,
];

export interface ApplicationRoleTrack {
  key: string;
  label: string;
  tierRoleIds: ApplicationTierRoleIds;
}

interface ApplicationConfig {
  reviewChannelId: string;
  reviewerRoleIds: string[];
  roleTracks: ApplicationRoleTrack[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidConfig(name: string, value: unknown, expected: string): never {
  const error = new Error(`config.json applications.${name} must be ${expected}.`);
  logger.error(error.message, { setting: name, value });
  throw error;
}

function readId(value: unknown, name: string): string;
function readId(value: unknown, name: string, optional: true): string | null;
function readId(
  value: unknown,
  name: string,
  optional = false,
): string | null {
  if (optional && (value === null || value === undefined)) return null;
  if (
    typeof value !== "string" ||
    !/^\d{17,20}$/.test(value.trim())
  ) {
    return invalidConfig(name, value, optional ? "a Discord ID or null" : "a Discord ID");
  }
  return value.trim();
}

function readRoleIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 25) {
    return invalidConfig("reviewerRoleIds", value, "an array of 1 to 25 role IDs");
  }
  const ids = value.map((roleId, index) =>
    readId(roleId, `reviewerRoleIds[${index}]`),
  );
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length !== ids.length) {
    return invalidConfig("reviewerRoleIds", value, "unique role IDs");
  }
  return uniqueIds;
}

function readRoleTracks(value: unknown): ApplicationRoleTrack[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 25) {
    return invalidConfig("roleTracks", value, "an array of 1 to 25 tracks");
  }

  const tracks = value.map((item, index): ApplicationRoleTrack => {
    const name = `roleTracks[${index}]`;
    if (!isRecord(item) || !isRecord(item.tierRoleIds)) {
      return invalidConfig(name, item, "an object with tierRoleIds");
    }

    const key = item.key;
    if (
      typeof key !== "string" ||
      !/^[a-z0-9_]{1,32}$/.test(key)
    ) {
      return invalidConfig(`${name}.key`, key, "a lowercase key using letters, numbers, and underscores");
    }
    if (typeof item.label !== "string" || !item.label.trim() || item.label.trim().length > 100) {
      return invalidConfig(`${name}.label`, item.label, "a non-empty label of at most 100 characters");
    }

    const tierRoleIds: ApplicationTierRoleIds = [
      readId(item.tierRoleIds.beginner, `${name}.tierRoleIds.beginner`, true),
      readId(item.tierRoleIds.professional, `${name}.tierRoleIds.professional`, true),
      readId(item.tierRoleIds.advanced, `${name}.tierRoleIds.advanced`, true),
    ];

    return {
      key,
      label: item.label.trim(),
      tierRoleIds,
    };
  });

  if (new Set(tracks.map((track) => track.key)).size !== tracks.length) {
    return invalidConfig("roleTracks", value, "unique track keys");
  }

  const configuredRoleIds = tracks.flatMap((track) =>
    track.tierRoleIds.filter((roleId): roleId is string => roleId !== null),
  );
  if (new Set(configuredRoleIds).size !== configuredRoleIds.length) {
    return invalidConfig("roleTracks.tierRoleIds", value, "unique role IDs across all tiers");
  }

  return tracks;
}

function loadApplicationConfig(): ApplicationConfig {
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

  if (!isRecord(parsed) || !isRecord(parsed.applications)) {
    return invalidConfig("applications", parsed, "an object");
  }

  return {
    reviewChannelId: readId(parsed.applications.reviewChannelId, "reviewChannelId"),
    reviewerRoleIds: readRoleIds(parsed.applications.reviewerRoleIds),
    roleTracks: readRoleTracks(parsed.applications.roleTracks),
  };
}

const applicationConfig = loadApplicationConfig();

export const applicationReviewChannelId = applicationConfig.reviewChannelId;
export const applicationReviewerRoleIds = applicationConfig.reviewerRoleIds;
export const applicationRoleTracks = applicationConfig.roleTracks;
