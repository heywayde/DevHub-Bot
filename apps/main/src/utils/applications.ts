import type { TalentApplication } from "@prisma/client";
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
  type Guild,
  type GuildMember,
  type Role,
} from "discord.js";
import {
  applicationRoleTracks,
  type ApplicationTier,
} from "../config/applications.js";
import { createEmbed } from "@devhub/shared";

export interface EligibleApplicationTrack {
  value: string;
  label: string;
  description: string;
  trackKey: string;
  trackLabel: string;
  tier: ApplicationTier;
  targetRoleId: string;
  targetRoleName: string;
  previousRoleId: string | null;
  previousRoleName: string | null;
}

export async function getEligibleApplicationTracks(
  guild: Guild,
  member: GuildMember,
): Promise<{ eligible: EligibleApplicationTrack[]; missingRoleNames: string[] }> {
  const roles = await guild.roles.fetch();
  const eligible: EligibleApplicationTrack[] = [];
  const missingRoleNames: string[] = [];

  for (const track of applicationRoleTracks) {
    let currentTier = 0;
    for (let index = 0; index < track.tierRoleIds.length; index += 1) {
      const roleId = track.tierRoleIds[index];
      if (roleId && member.roles.cache.has(roleId)) currentTier = index + 1;
    }

    if (currentTier >= track.tierRoleIds.length) continue;

    const targetRoleId = track.tierRoleIds[currentTier];
    const targetRole = targetRoleId ? roles.get(targetRoleId) : undefined;
    if (!targetRoleId || !targetRole) {
      const tierLabel = ["beginner", "professional", "advanced"][currentTier];
      missingRoleNames.push(`${track.label} [${tierLabel}]`);
      continue;
    }

    const previousRoleId =
      currentTier > 0 ? track.tierRoleIds[currentTier - 1] : null;
    const previousRole = previousRoleId ? roles.get(previousRoleId) : undefined;
    if (currentTier > 0 && !previousRole) {
      missingRoleNames.push(
        `${track.label} [${["beginner", "professional", "advanced"][currentTier - 1]}]`,
      );
      continue;
    }

    const tier = (currentTier + 1) as ApplicationTier;
    eligible.push({
      value: `${track.key}:${tier}`,
      label: targetRole.name,
      description: `Apply for tier ${tier} in ${track.label}.`,
      trackKey: track.key,
      trackLabel: track.label,
      tier,
      targetRoleId,
      targetRoleName: targetRole.name,
      previousRoleId: previousRole?.id ?? null,
      previousRoleName: previousRole?.name ?? null,
    });
  }

  return { eligible, missingRoleNames };
}

export function findEligibleApplicationTrack(
  eligible: EligibleApplicationTrack[],
  value: string,
): EligibleApplicationTrack | undefined {
  return eligible.find((track) => track.value === value);
}

export function buildApplicationRoleSelect(
  eligible: EligibleApplicationTrack[],
): ActionRowBuilder<StringSelectMenuBuilder> {
  const menu = new StringSelectMenuBuilder()
    .setCustomId("application:select-role")
    .setPlaceholder("Choose the role and tier to apply for")
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(
      eligible.map((track) => ({
        label: track.label,
        value: track.value,
        description: track.description,
      })),
    );

  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
}

export function buildExperienceModal(selectedRoleValue: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`application:experience-submit:${selectedRoleValue}`)
    .setTitle("Your Experience")
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId("experience")
          .setLabel("Describe your relevant experience")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
          .setMaxLength(1000),
      ),
    );
}

export function buildDeclineReasonModal(
    applicationId: string,
    reviewMessageId: string,
): ModalBuilder {
    return new ModalBuilder()
      .setCustomId(`application:reject-submit:${applicationId}:${reviewMessageId}`)
      .setTitle("Decline application")
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId("reason")
            .setLabel("Reason for declining")
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true)
            .setMaxLength(900),
        ),
      );
}

export function formatApplicationReason(reason: string): string {
    const safeReason = reason.replace(/```/g, "ˋˋˋ");
    return `\`\`\`text\n${safeReason}\n\`\`\``;
}

export function buildWorkSamplesModal(applicationId: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`application:samples-submit:${applicationId}`)
    .setTitle("Work Examples")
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
        .setLabel("Attach work example files")
        .setFileUploadComponent(
          new FileUploadBuilder()
            .setCustomId("files")
            .setRequired(false)
            .setMinValues(0)
            .setMaxValues(10),
        ),
    );
}

export function buildWorkSamplesPrompt(applicationId: string) {
  return {
    embeds: [
      createEmbed("primary")
        .setAuthor({ name: "DEVHUB  /  TALENT APPLICATIONS" })
        .setTitle("Step 2  ·  Share your work")
        .setDescription(
          "Show us what you can do. Add at least **2 examples** using file uploads, links, or a mix of both.\n\nFor links, add one **HTTP/HTTPS URL per line**. You can submit up to 10 examples.",
        )
        .addFields(
          {
            name: "Minimum",
            value: "2 work examples",
            inline: true,
          },
          {
            name: "Accepted",
            value: "Files and links",
            inline: true,
          },
        )
        .setFooter({ text: "Your examples will only be shared with the review team." }),
    ],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`application:work:${applicationId}`)
          .setLabel("Add work examples")
          .setEmoji("📎")
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`application:cancel:${applicationId}`)
          .setLabel("Cancel draft")
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
  };
}

export function buildDraftResumePayload(application: TalentApplication) {
  const hasExperience = Boolean(application.experience);
  const nextStepLabel = hasExperience
    ? "Continue with work examples"
    : "Continue with experience";

  return {
    embeds: [
      createEmbed("warning")
        .setAuthor({ name: "DEVHUB  /  TALENT APPLICATIONS" })
        .setTitle("Your application draft is saved")
        .setDescription(
          `You have a saved application for **${application.targetRoleName}**. Pick up where you left off whenever you're ready.`,
        )
        .addFields(
          { name: "Progress", value: application.experience ? "Work examples" : "Experience", inline: true },
          { name: "Status", value: "Draft", inline: true },
        ),
    ],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(
            hasExperience
              ? `application:work:${application.id}`
              : `application:experience:${application.trackKey}:${application.tier}`,
          )
          .setLabel(nextStepLabel)
          .setEmoji(hasExperience ? "📎" : "📝")
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(`application:cancel:${application.id}`)
          .setLabel("Cancel draft")
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
  };
}

export function buildReviewButtons(
  applicationId: string,
): ActionRowBuilder<ButtonBuilder>[] {
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`application:approve:${applicationId}`)
        .setLabel("Approve")
        .setEmoji("✅")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`application:reject:${applicationId}`)
        .setLabel("Decline")
        .setEmoji("✖️")
        .setStyle(ButtonStyle.Danger),
    ),
  ];
}

export function buildApplicationReviewEmbed(
  application: TalentApplication,
): EmbedBuilder {
  const variant =
    application.status === "APPROVED"
      ? "success"
      : application.status === "REJECTED"
        ? "danger"
        : application.status === "PENDING"
          ? "warning"
          : "primary";
  const statusLabel =
    application.status === "PENDING"
      ? "🟡 Pending review"
      : application.status === "APPROVED"
        ? "🟢 Approved"
        : application.status === "REJECTED"
          ? "🔴 Declined"
          : "🔵 Draft";
  const tierLabel = ["Beginner", "Professional", "Advanced"][application.tier - 1] ?? `Tier ${application.tier}`;
  const embed = createEmbed(variant)
    .setAuthor({ name: "DEVHUB  /  TALENT APPLICATIONS" })
    .setTitle(`${application.trackLabel}  ·  ${tierLabel}`)
    .setDescription(
      application.status === "PENDING"
        ? "A new application is ready for staff review."
        : `Application ${application.status.toLowerCase()}.`,
    )
    .addFields(
      {
        name: "Applicant",
        value: `<@${application.applicantId}> (\`${application.applicantId}\`)`,
        inline: true,
      },
      {
        name: "Status",
        value: statusLabel,
        inline: true,
      },
      {
        name: "Requested role",
        value: `<@&${application.targetRoleId}>  ·  **${application.targetRoleName}**`,
        inline: false,
      },
      {
        name: "Relevant experience",
        value: application.experience?.slice(0, 1000) || "Not provided",
      },
    )
    .setTimestamp(application.createdAt)
    .setFooter({ text: `Application ${application.id}  ·  DevHub Talent Team` });

  for (
    let index = 0;
    index < application.sampleUrls.length && index < 10;
    index += 1
  ) {
    const url = application.sampleUrls[index]!;
    const name = application.sampleNames[index] ?? `Work example ${index + 1}`;
    embed.addFields({
      name: `📎 ${name.replace(/[\[\]]/g, "").slice(0, 240) || `Work example ${index + 1}`}`,
      value: url.length <= 1000 ? `<${url}>` : "The submitted link is too long to display.",
    });
  }

  if (application.reviewerId) {
    embed.addFields({
      name: "Reviewed by",
      value: `<@${application.reviewerId}>`,
      inline: true,
    });
  }

  if (application.status === "REJECTED" && application.reviewReason) {
    embed.addFields({
      name: "Reason for declining",
      value: formatApplicationReason(application.reviewReason),
    });
  }

  return embed;
}

export async function findApplicationRole(
  guild: Guild,
  roleId: string,
): Promise<Role | undefined> {
  return (await guild.roles.fetch(roleId)) ?? undefined;
}
