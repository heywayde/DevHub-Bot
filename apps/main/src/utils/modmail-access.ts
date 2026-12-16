import { PermissionFlagsBits, type ChatInputCommandInteraction } from "discord.js";

function memberHasAnyRole(
  interaction: ChatInputCommandInteraction,
  roleIds: Array<string | null | undefined>,
): boolean {
  const allowedRoleIds = roleIds.filter(
    (roleId): roleId is string => Boolean(roleId),
  );
  if (allowedRoleIds.length === 0) return false;

  const member = interaction.member;
  if (!member || !("roles" in member)) return false;
  const roles = member.roles;
  return Array.isArray(roles)
    ? allowedRoleIds.some((roleId) => roles.includes(roleId))
    : allowedRoleIds.some((roleId) => roles.cache.has(roleId));
}

export function hasModmailStaffAccess(
  interaction: ChatInputCommandInteraction,
  moderatorRoleId: string | null | undefined,
  supportRoleId: string | null | undefined = null,
): boolean {
  if (
    interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ||
    interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)
  ) {
    return true;
  }
  return memberHasAnyRole(interaction, [supportRoleId, moderatorRoleId]);
}

export function hasModmailClaimManagementAccess(
  interaction: ChatInputCommandInteraction,
  claimedById: string | null,
  moderatorRoleId: string | null,
): boolean {
  return (
    claimedById === interaction.user.id ||
    interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) === true ||
    interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages) === true ||
    memberHasAnyRole(interaction, [moderatorRoleId])
  );
}
