import { TalentApplicationStatus } from "@prisma/client";
import {
  Events,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonInteraction,
  type Client,
  type EmbedBuilder,
  type Guild,
  type GuildMember,
  type ModalSubmitInteraction,
  type Role,
  type StringSelectMenuInteraction,
} from "discord.js";
import {
  createLogger,
  createEmbed,
  prisma,
  requireEnv,
  type BotEventModule,
} from "@devhub/shared";
import {
  applicationReviewChannelId,
  applicationReviewerRoleIds,
  applicationRoleTracks,
} from "../config/applications.js";
import {
  buildApplicationReviewEmbed,
  buildDeclineReasonModal,
  buildDraftResumePayload,
  buildExperienceModal,
  buildReviewButtons,
  buildWorkSamplesModal,
  buildWorkSamplesPrompt,
  formatApplicationReason,
  findApplicationRole,
  findEligibleApplicationTrack,
  getEligibleApplicationTracks,
} from "../utils/applications.js";

const logger = createLogger("APPLICATIONS");
const applicationPrefix = "application:";

function isApplicationUniqueError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

async function findDraft(
  applicationId: string,
  applicantId: string,
) {
  return prisma.talentApplication.findFirst({
    where: {
      id: applicationId,
      applicantId,
      guildId: requireEnv("SUPPORT_GUILD_ID"),
      status: TalentApplicationStatus.DRAFT,
    },
  });
}

async function handleRoleSelection(
  interaction: StringSelectMenuInteraction,
): Promise<void> {
  if (interaction.guildId || interaction.values.length !== 1) {
    await interaction.reply({
      content: "Role applications must be continued from the DM sent by `/apply`.",
    });
    return;
  }

  const selectedRoleValue = interaction.values[0]!;
  const [trackKey, tierValue] = selectedRoleValue.split(":");
  if (
    !trackKey ||
    !["1", "2", "3"].includes(tierValue ?? "") ||
    !applicationRoleTracks.some((track) => track.key === trackKey)
  ) {
    await interaction.reply({
      content: "That role selection is invalid. Run `/apply` in the server to try again.",
    });
    return;
  }
  await interaction.showModal(buildExperienceModal(selectedRoleValue));
}

async function handleExperienceSubmit(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  const selectedRoleValue = interaction.customId.slice(
    "application:experience-submit:".length,
  );
  if (
    !/^[a-z0-9_]+:[123]$/.test(selectedRoleValue) ||
    interaction.guildId
  ) {
    await interaction.reply({ content: "This application form is invalid." });
    return;
  }

  await interaction.deferReply();
  const experience = interaction.fields.getTextInputValue("experience").trim();
  if (!experience) {
    await interaction.editReply({
      content: "Please provide a description of your relevant experience.",
    });
    return;
  }

  const guildId = requireEnv("SUPPORT_GUILD_ID");
  const guild = await interaction.client.guilds.fetch(guildId);
  const member = await guild.members.fetch(interaction.user.id);
  const { eligible } = await getEligibleApplicationTracks(guild, member);
  const selectedTrack = findEligibleApplicationTrack(
    eligible,
    selectedRoleValue,
  );
  if (!selectedTrack) {
    await interaction.editReply({
      content:
        "That role is no longer available at your current tier. Run `/apply` in the server to refresh your choices.",
    });
    return;
  }

  const activeKey = `${guildId}:${interaction.user.id}`;
  const activeApplication = await prisma.talentApplication.findUnique({
    where: { activeKey },
  });
  if (activeApplication) {
    if (activeApplication.status === TalentApplicationStatus.PENDING) {
      await interaction.editReply({
        content: "You already have an application waiting for staff review.",
      });
      return;
    } else if (activeApplication.status === TalentApplicationStatus.DRAFT) {
      if (
        activeApplication.trackKey === selectedTrack.trackKey &&
        activeApplication.tier === selectedTrack.tier
      ) {
        await prisma.talentApplication.update({
          where: { id: activeApplication.id },
          data: { experience },
        });
        await interaction.editReply(buildWorkSamplesPrompt(activeApplication.id));
      } else {
        await interaction.editReply(buildDraftResumePayload(activeApplication));
      }
      return;
    }
    await prisma.talentApplication.update({
      where: { id: activeApplication.id },
      data: { activeKey: null },
    });
  }

  await prisma.guildConfig.upsert({
    where: { guildId },
    create: { guildId },
    update: {},
  });

  let application;
  try {
    application = await prisma.talentApplication.create({
      data: {
        guildId,
        applicantId: interaction.user.id,
        activeKey,
        trackKey: selectedTrack.trackKey,
        trackLabel: selectedTrack.trackLabel,
        tier: selectedTrack.tier,
        targetRoleId: selectedTrack.targetRoleId,
        targetRoleName: selectedTrack.targetRoleName,
        previousRoleId: selectedTrack.previousRoleId,
        previousRoleName: selectedTrack.previousRoleName,
        experience,
      },
    });
  } catch (error) {
    if (!isApplicationUniqueError(error)) throw error;
    const active = await prisma.talentApplication.findUnique({
      where: { activeKey },
    });
    await interaction.editReply(
      active?.status === TalentApplicationStatus.DRAFT
        ? buildDraftResumePayload(active)
        : {
            content: "You already have an application draft or one waiting for review.",
          },
    );
    return;
  }
  await interaction.editReply(buildWorkSamplesPrompt(application.id));
}

async function handleDraftButton(interaction: ButtonInteraction): Promise<void> {
  if (interaction.guildId) {
    await interaction.reply({
      content: "This application step is only available in your DMs.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const [, action, applicationId] = interaction.customId.split(":");
  if (!applicationId && action !== "experience") {
    await interaction.reply({ content: "This application action is invalid." });
    return;
  }

  if (action === "cancel") {
    await interaction.deferUpdate();
    await prisma.talentApplication.deleteMany({
      where: {
        id: applicationId,
        applicantId: interaction.user.id,
        status: TalentApplicationStatus.DRAFT,
      },
    });
    await interaction.editReply({
      content: "Your application draft was cancelled.",
      embeds: [],
      components: [],
    });
    return;
  }

  if (action === "experience") {
    const roleValue = interaction.customId.slice("application:experience:".length);
    await interaction.showModal(buildExperienceModal(roleValue));
    return;
  }

  if (action === "work") {
    await interaction.showModal(buildWorkSamplesModal(applicationId!));
    return;
  }

  await interaction.reply({ content: "This application action is invalid." });
}

function parseLinks(rawLinks: string): string[] | null {
  const links = rawLinks
    .split(/\r?\n/)
    .map((link) => link.trim())
    .filter(Boolean);

  for (const link of links) {
    if (link.length > 1000) return null;
    try {
      const url = new URL(link);
      if (
        (url.protocol !== "http:" && url.protocol !== "https:") ||
        url.username ||
        url.password
      ) {
        return null;
      }
    } catch {
      return null;
    }
  }
  return links;
}

async function getReviewChannel(guild: Guild) {
  const channel = await guild.channels.fetch(applicationReviewChannelId);
  if (!channel?.isTextBased() || !("send" in channel)) return null;

  const botMember = guild.members.me ?? (await guild.members.fetchMe());
  const permissions = channel.permissionsFor(botMember);
  if (
    !permissions?.has(PermissionFlagsBits.ViewChannel) ||
    !permissions.has(PermissionFlagsBits.SendMessages) ||
    !permissions.has(PermissionFlagsBits.EmbedLinks)
  ) {
    return null;
  }
  return channel;
}

async function handleSamplesSubmit(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  const applicationId = interaction.customId.split(":")[2];
  if (!applicationId || interaction.guildId) {
    await interaction.reply({ content: "This work-example form is invalid." });
    return;
  }

  await interaction.deferReply();
  const application = await findDraft(applicationId, interaction.user.id);
  if (!application || !application.experience) {
    await interaction.editReply({
      content: "This application draft is no longer active. Run `/apply` to continue.",
    });
    return;
  }

  const links = parseLinks(interaction.fields.getTextInputValue("links") ?? "");
  if (!links) {
    await interaction.editReply({
      content: "Every link must be a valid HTTP or HTTPS URL no longer than 1,000 characters.",
    });
    return;
  }
  const uploadedFiles = interaction.fields.getUploadedFiles("files", false);
  const examples = [
    ...links.map((url) => ({ name: "Link", url })),
    ...(uploadedFiles
      ? [...uploadedFiles.values()].map((file) => ({
          name: file.name,
          url: file.url,
        }))
      : []),
  ];
  const uniqueExamples = examples.filter(
    (example, index) =>
      examples.findIndex((candidate) => candidate.url === example.url) === index,
  );

  if (uniqueExamples.length < 2) {
    await interaction.editReply({
      content: "At least 2 work examples are required. Add more files or links.",
    });
    return;
  }
  if (uniqueExamples.length > 10) {
    await interaction.editReply({
      content: "Please submit no more than 10 work examples.",
    });
    return;
  }
  if (uniqueExamples.some((example) => example.url.length > 1000)) {
    await interaction.editReply({
      content: "One of the uploaded files has a URL too long to include in the review card. Please use a link instead.",
    });
    return;
  }

  const guildId = requireEnv("SUPPORT_GUILD_ID");
  const guild = await interaction.client.guilds.fetch(guildId);
  const reviewChannel = await getReviewChannel(guild);
  if (!reviewChannel) {
    await interaction.editReply({
      content:
        "The application review channel is missing or the bot lacks View Channel, Send Messages, or Embed Links there. Staff need to check the application configuration.",
    });
    return;
  }

  const claimed = await prisma.talentApplication.updateMany({
    where: {
      id: application.id,
      applicantId: interaction.user.id,
      status: TalentApplicationStatus.DRAFT,
    },
    data: {
      status: TalentApplicationStatus.PENDING,
      sampleUrls: uniqueExamples.map((example) => example.url),
      sampleNames: uniqueExamples.map((example) => example.name),
    },
  });
  if (claimed.count !== 1) {
    await interaction.editReply({
      content: "This application has already been submitted or is no longer active.",
    });
    return;
  }

  let reviewMessageId: string | undefined;
  try {
    const pendingApplication = await prisma.talentApplication.findUniqueOrThrow({
      where: { id: application.id },
    });
    const reviewMessage = await reviewChannel.send({
      embeds: [buildApplicationReviewEmbed(pendingApplication)],
      components: buildReviewButtons(application.id),
      allowedMentions: { parse: [] },
    });
    reviewMessageId = reviewMessage.id;
    await prisma.talentApplication.update({
      where: { id: application.id },
      data: {
        reviewChannelId: reviewChannel.id,
        reviewMessageId,
      },
    });
  } catch (error) {
    await prisma.talentApplication.updateMany({
      where: {
        id: application.id,
        status: TalentApplicationStatus.PENDING,
      },
      data: {
        status: TalentApplicationStatus.DRAFT,
        reviewChannelId: null,
        reviewMessageId: null,
      },
    });
    if (reviewMessageId) {
      try {
        await reviewChannel.messages.delete(reviewMessageId);
      } catch (cleanupError) {
        logger.error("Could not remove an orphaned application review card.", {
          error: cleanupError,
          applicationId: application.id,
          reviewMessageId,
        });
      }
    }
    logger.error("Could not submit a role application for staff review.", {
      error,
      applicationId: application.id,
      applicantId: interaction.user.id,
    });
    await interaction.editReply({
      content:
        "I could not send your application to staff review. Your draft is saved; use `/apply` in the server to retry.",
    });
    return;
  }

  await interaction.editReply({
    embeds: [
      createEmbed("success")
        .setAuthor({ name: "DEVHUB  /  TALENT APPLICATIONS" })
        .setTitle("Application submitted")
        .setDescription(
          "Your application is now with the review team. We will DM you when they have made a decision.",
        )
        .addFields({
          name: "Requested role",
          value: `<@&${application.targetRoleId}>  ·  **${application.targetRoleName}**`,
        })
        .setFooter({ text: `Application ${application.id}` }),
    ],
    components: [],
  });
}

async function notifyApplicant(
  client: Client,
  applicantId: string,
  embed: EmbedBuilder,
  applicationId: string,
): Promise<boolean> {
  try {
    const user = await client.users.fetch(applicantId);
    await user.send({ embeds: [embed] });
    return true;
  } catch (error) {
    logger.warn("Could not DM the applicant about the review decision.", {
      error,
      applicantId,
      applicationId,
    });
    return false;
  }
}

async function handleReviewButton(interaction: ButtonInteraction): Promise<void> {
  if (!interaction.inGuild() || !interaction.guild) {
    await interaction.reply({
      content: "Applications can only be reviewed in the configured server.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (interaction.guildId !== requireEnv("SUPPORT_GUILD_ID")) {
    await interaction.reply({
      content: "This review action is not available in this server.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const [, action, applicationId] = interaction.customId.split(":");
  if (!applicationId || interaction.channelId !== applicationReviewChannelId) {
    await interaction.reply({
      content: "This review action is invalid.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (action === "reject") {
    await interaction.showModal(
      buildDeclineReasonModal(applicationId, interaction.message.id),
    );
    return;
  }
  if (action !== "approve") {
    await interaction.reply({
      content: "This review action is invalid.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const reviewer = await interaction.guild.members.fetch(interaction.user.id);
  if (!applicationReviewerRoleIds.some((roleId) => reviewer.roles.cache.has(roleId))) {
    await interaction.editReply({
      content: "You do not have a role that can review applications.",
    });
    return;
  }

  const application = await prisma.talentApplication.findFirst({
    where: {
      id: applicationId,
      guildId: interaction.guildId,
      status: TalentApplicationStatus.PENDING,
      reviewMessageId: interaction.message.id,
      reviewChannelId: interaction.channelId,
    },
  });
  if (!application) {
    await interaction.editReply({
      content: "This application is no longer pending or this is not its review card.",
    });
    return;
  }

  let targetMember: GuildMember | undefined;
  let targetRole: Role | undefined;
  let previousRole: Role | undefined;
  let botMember: GuildMember | undefined;
  if (action === "approve") {
    try {
      [targetMember, targetRole, previousRole, botMember] = await Promise.all([
        interaction.guild.members.fetch(application.applicantId),
        findApplicationRole(interaction.guild, application.targetRoleId),
        application.previousRoleId
          ? findApplicationRole(interaction.guild, application.previousRoleId)
          : Promise.resolve(undefined),
        interaction.guild.members.fetchMe(),
      ]);
    } catch (error) {
      logger.error("Could not load roles or member for an application approval.", {
        error,
        applicationId,
        applicantId: application.applicantId,
      });
      await interaction.editReply({
        content: "I could not load the applicant or configured role. The application remains pending.",
      });
      return;
    }

    if (!targetRole) {
      await interaction.editReply({
        content: `The configured role ID \`${application.targetRoleId}\` was not found. The application remains pending.`,
      });
      return;
    }
    if (application.previousRoleId && !previousRole) {
      await interaction.editReply({
        content: `The previous tier role ID \`${application.previousRoleId}\` was not found. The application remains pending.`,
      });
      return;
    }
    if (
      !botMember.permissions.has(PermissionFlagsBits.ManageRoles) ||
      botMember.roles.highest.comparePositionTo(targetRole) <= 0 ||
      (previousRole &&
        targetMember.roles.cache.has(previousRole.id) &&
        botMember.roles.highest.comparePositionTo(previousRole) <= 0)
    ) {
      await interaction.editReply({
        content:
          "I need Manage Roles and a role higher than both application tiers to approve this application. It remains pending.",
      });
      return;
    }
  }

  const updated = await prisma.talentApplication.updateMany({
    where: {
      id: application.id,
      status: TalentApplicationStatus.PENDING,
      reviewMessageId: interaction.message.id,
    },
    data: {
      status: TalentApplicationStatus.APPROVED,
      reviewerId: interaction.user.id,
      reviewedAt: new Date(),
    },
  });
  if (updated.count !== 1) {
    await interaction.editReply({
      content: "Another reviewer has already handled this application.",
    });
    return;
  }

  if (action === "approve" && targetMember && targetRole && botMember) {
    let targetRoleWasAdded = false;
    try {
      if (!targetMember.roles.cache.has(targetRole.id)) {
        await targetMember.roles.add(targetRole, `DevHub application ${application.id} approved`);
        targetRoleWasAdded = true;
      }
      if (previousRole && targetMember.roles.cache.has(previousRole.id)) {
        await targetMember.roles.remove(
          previousRole,
          `Promoted to ${application.targetRoleName} via application`,
        );
      }
    } catch (error) {
      if (targetRoleWasAdded) {
        try {
          await targetMember.roles.remove(
            targetRole,
            `Rolling back failed application ${application.id} approval`,
          );
        } catch (rollbackError) {
          logger.error("Could not roll back a partially applied application role.", {
            error: rollbackError,
            applicationId,
            applicantId: application.applicantId,
            roleId: targetRole.id,
          });
        }
      }
      await prisma.talentApplication.updateMany({
        where: {
          id: application.id,
          status: TalentApplicationStatus.APPROVED,
          reviewerId: interaction.user.id,
        },
        data: {
          status: TalentApplicationStatus.PENDING,
          reviewerId: null,
          reviewedAt: null,
        },
      });
      logger.error("Could not grant the approved application role.", {
        error,
        applicationId,
        applicantId: application.applicantId,
        roleId: targetRole.id,
      });
      await interaction.editReply({
        content: "Discord could not update the applicant's roles. The application remains pending.",
      });
      return;
    }

    await prisma.talentApplication.updateMany({
      where: {
        id: application.id,
        status: TalentApplicationStatus.APPROVED,
        reviewerId: interaction.user.id,
      },
      data: { activeKey: null },
    });
  }

  const reviewedApplication = await prisma.talentApplication.findUniqueOrThrow({
    where: { id: application.id },
  });
  try {
    await interaction.message.edit({
      embeds: [buildApplicationReviewEmbed(reviewedApplication)],
      components: [],
    });
  } catch (error) {
    logger.error("Could not update the application review card after review.", {
      error,
      applicationId,
      reviewMessageId: interaction.message.id,
    });
  }

  const notified = await notifyApplicant(
    interaction.client,
    application.applicantId,
    createEmbed("success")
      .setAuthor({ name: "DEVHUB  /  TALENT APPLICATIONS" })
      .setTitle("Application approved")
      .setDescription(
        "Congratulations! Your application was approved and your role has been updated.",
      )
      .addFields({
        name: "Reviewed role",
        value: `<@&${application.targetRoleId}>  ·  **${application.targetRoleName}**`,
        inline: true,
      })
      .setFooter({ text: `Application ${application.id}` }),
    application.id,
  );
  await interaction.editReply({
    content: `Application approved and role updated.${notified ? "" : " I could not DM the applicant."}`,
  });
}

async function handleRejectModal(
  interaction: ModalSubmitInteraction,
): Promise<void> {
  if (
    !interaction.inGuild() ||
    !interaction.guild ||
    interaction.guildId !== requireEnv("SUPPORT_GUILD_ID") ||
    interaction.channelId !== applicationReviewChannelId
  ) {
    await interaction.reply({
      content: "This decline form is not valid in this server or channel.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const [, action, applicationId, reviewMessageId] =
    interaction.customId.split(":");
  if (
    action !== "reject-submit" ||
    !applicationId ||
    !reviewMessageId
  ) {
    await interaction.reply({
      content: "This decline form is invalid.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const reviewer = await interaction.guild.members.fetch(interaction.user.id);
  if (!applicationReviewerRoleIds.some((roleId) => reviewer.roles.cache.has(roleId))) {
    await interaction.editReply({
      content: "You do not have a role that can review applications.",
    });
    return;
  }

  const reason = interaction.fields.getTextInputValue("reason").trim();
  if (!reason) {
    await interaction.editReply({
      content: "Please enter a reason before declining the application.",
    });
    return;
  }

  const application = await prisma.talentApplication.findFirst({
    where: {
      id: applicationId,
      guildId: interaction.guildId,
      status: TalentApplicationStatus.PENDING,
      reviewMessageId,
      reviewChannelId: interaction.channelId,
    },
  });
  if (!application) {
    await interaction.editReply({
      content: "This application is no longer pending or this is not its review card.",
    });
    return;
  }

  const updated = await prisma.talentApplication.updateMany({
    where: {
      id: application.id,
      status: TalentApplicationStatus.PENDING,
      reviewMessageId,
    },
    data: {
      status: TalentApplicationStatus.REJECTED,
      reviewerId: interaction.user.id,
      reviewedAt: new Date(),
      reviewReason: reason,
      activeKey: null,
    },
  });
  if (updated.count !== 1) {
    await interaction.editReply({
      content: "Another reviewer has already handled this application.",
    });
    return;
  }

  const reviewedApplication = await prisma.talentApplication.findUniqueOrThrow({
    where: { id: application.id },
  });
  const reviewChannel = await interaction.guild.channels.fetch(
    applicationReviewChannelId,
  );
  if (reviewChannel?.isTextBased() && "messages" in reviewChannel) {
    try {
      const reviewMessage = await reviewChannel.messages.fetch(reviewMessageId);
      await reviewMessage.edit({
        embeds: [buildApplicationReviewEmbed(reviewedApplication)],
        components: [],
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      logger.error("Could not update the declined application review card.", {
        error,
        applicationId,
        reviewMessageId,
      });
    }
  }

  const notified = await notifyApplicant(
    interaction.client,
    application.applicantId,
    createEmbed("danger")
      .setAuthor({ name: "DEVHUB  /  TALENT APPLICATIONS" })
      .setTitle("Application declined")
      .setDescription(
        "Thank you for taking the time to apply. The review team left this feedback:",
      )
      .addFields(
        {
          name: "Reason",
          value: formatApplicationReason(reason),
        },
        {
          name: "Role",
          value: `<@&${application.targetRoleId}>  ·  **${application.targetRoleName}**`,
        },
      )
      .setFooter({ text: `Application ${application.id}` }),
    application.id,
  );
  await interaction.editReply({
    content: `Application declined.${notified ? "" : " I could not DM the applicant."}`,
  });
}

export const event: BotEventModule = {
  register(client): void {
    client.on(Events.InteractionCreate, async (interaction) => {
      if (
        !("customId" in interaction) ||
        typeof interaction.customId !== "string" ||
        !interaction.customId.startsWith(applicationPrefix)
      ) {
        return;
      }

      try {
        if (interaction.isStringSelectMenu()) {
          if (interaction.customId === "application:select-role") {
            await handleRoleSelection(interaction);
          } else {
            await interaction.reply({
              content: "This application selection is invalid.",
              ...(interaction.inGuild() ? { flags: MessageFlags.Ephemeral } : {}),
            });
          }
          return;
        }
        if (interaction.isButton()) {
          if (
            interaction.customId.startsWith("application:approve:") ||
            interaction.customId.startsWith("application:reject:")
          ) {
            await handleReviewButton(interaction);
          } else {
            await handleDraftButton(interaction);
          }
          return;
        }
        if (interaction.isModalSubmit()) {
          if (interaction.customId.startsWith("application:experience-submit:")) {
            await handleExperienceSubmit(interaction);
          } else if (interaction.customId.startsWith("application:samples-submit:")) {
            await handleSamplesSubmit(interaction);
          } else if (interaction.customId.startsWith("application:reject-submit:")) {
            await handleRejectModal(interaction);
          } else {
            await interaction.reply({
              content: "This application form is invalid.",
              ...(interaction.inGuild() ? { flags: MessageFlags.Ephemeral } : {}),
            });
          }
        }
      } catch (error) {
        logger.error("Application interaction failed.", {
          error,
          userId: interaction.user.id,
          guildId: interaction.guildId,
          customId: interaction.customId,
        });
        try {
          if (interaction.deferred || interaction.replied) {
            await interaction.editReply({
              content: "I could not complete that application step. Please try again.",
            });
          } else {
            await interaction.reply({
              content: "I could not complete that application step. Please try again.",
              ...(interaction.inGuild() ? { flags: MessageFlags.Ephemeral } : {}),
            });
          }
        } catch (replyError) {
          logger.error("Could not notify the user about an application interaction failure.", {
            error: replyError,
            userId: interaction.user.id,
            customId: interaction.customId,
          });
        }
      }
    });
  },
};
