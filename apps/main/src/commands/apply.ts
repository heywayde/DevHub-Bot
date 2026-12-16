import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type MessageCreateOptions,
} from "discord.js";
import {
  createLogger,
  createEmbed,
  prisma,
  requireEnv,
  type BotCommand,
} from "@devhub/shared";
import {
  buildApplicationRoleSelect,
  buildDraftResumePayload,
  getEligibleApplicationTracks,
} from "../utils/applications.js";

const logger = createLogger("APPLICATIONS");

async function sendApplicationDm(
  interaction: ChatInputCommandInteraction,
  payload: MessageCreateOptions,
): Promise<boolean> {
  try {
    const dm = await interaction.user.createDM();
    await dm.send(payload);
    return true;
  } catch (error) {
    logger.error("Could not send an application DM.", {
      error,
      guildId: interaction.guildId,
      userId: interaction.user.id,
    });
    return false;
  }
}

export const command: BotCommand = {
  data: new SlashCommandBuilder()
    .setName("apply")
    .setDescription("Start or continue a DevHub role application in DMs.")
    .setDefaultMemberPermissions(PermissionFlagsBits.SendMessages),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (
      !interaction.inGuild() ||
      !interaction.guild ||
      interaction.guildId !== requireEnv("SUPPORT_GUILD_ID")
    ) {
      await interaction.reply({
        content: "Applications can only be started in the DevHub support server.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const guildId = interaction.guildId;
    let activeApplication = await prisma.talentApplication.findFirst({
      where: { guildId, applicantId: interaction.user.id, activeKey: `${guildId}:${interaction.user.id}` },
      orderBy: { updatedAt: "desc" },
    });

    if (
      activeApplication?.status === "APPROVED" ||
      activeApplication?.status === "REJECTED"
    ) {
      await prisma.talentApplication.updateMany({
        where: { id: activeApplication.id, activeKey: `${guildId}:${interaction.user.id}` },
        data: { activeKey: null },
      });
      activeApplication = null;
    }

    if (activeApplication?.status === "PENDING") {
      const sent = await sendApplicationDm(interaction, {
        content: "Your DevHub role application is already waiting for staff review.",
      });
      await interaction.editReply({
        content: sent
          ? "You already have an application waiting for review. I sent you a DM."
          : "You already have an application waiting for review. Enable DMs from this server to receive updates.",
      });
      return;
    }

    if (activeApplication?.status === "DRAFT") {
      const sent = await sendApplicationDm(
        interaction,
        buildDraftResumePayload(activeApplication),
      );
      await interaction.editReply({
        content: sent
          ? "I sent your saved application draft to your DMs."
          : "Your draft is saved. Enable DMs from this server, then run `/apply` again to continue.",
      });
      return;
    }

    const member = await interaction.guild.members.fetch(interaction.user.id);
    const { eligible, missingRoleNames } =
      await getEligibleApplicationTracks(interaction.guild, member);
    if (missingRoleNames.length > 0) {
      logger.warn("Configured application tier roles were not found in the support server.", {
        guildId,
        roleNames: missingRoleNames,
      });
    }
    if (eligible.length === 0) {
      const missing = missingRoleNames.slice(0, 5);
      const details = missing.length
        ? ` Configure their role IDs in \`config.json\` under \`applications.roleTracks[].tierRoleIds\` (for example: ${missing.map((name) => `\`${name}\``).join(", ")}).`
        : "";
      await interaction.editReply({
        content: `There are no next-tier roles available for you to apply for.${details}`,
      });
      return;
    }

    const sent = await sendApplicationDm(interaction, {
      embeds: [
        createEmbed("primary")
          .setAuthor({ name: "DEVHUB  /  TALENT APPLICATIONS" })
          .setTitle("Start your application")
          .setDescription(
            "Build your DevHub profile in a few steps. Choose **one role** to apply for; you can submit another application after this one is reviewed.",
          )
          .addFields(
            {
              name: "01  ·  Choose a role",
              value: "Only the next tier you qualify for will be shown.",
            },
            {
              name: "02  ·  Tell us about your experience",
              value: "Share relevant experience for your chosen role.",
            },
            {
              name: "03  ·  Share your work",
              value: "Submit at least two examples for the review team.",
            },
          )
          .setFooter({ text: "Your application is private to the DevHub review team." }),
      ],
      components: [buildApplicationRoleSelect(eligible)],
      allowedMentions: { parse: [] },
    });
    await interaction.editReply({
      content: sent
        ? "I sent you a DM to continue your application."
        : "I could not DM you. Enable direct messages from this server, then run `/apply` again.",
    });
  },
};
