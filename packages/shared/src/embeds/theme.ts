import { EmbedBuilder } from "discord.js";

export const embedTheme = {
  colors: {
    primary: 0x5865f2,
    success: 0x57f287,
    warning: 0xfee75c,
    danger: 0xed4245,
    neutral: 0x2b2d31,
  },
  footer: "DevHub",
} as const;

export type EmbedVariant = keyof typeof embedTheme.colors;
export type EmbedOptions = ConstructorParameters<typeof EmbedBuilder>[0];

export function createEmbed(
  variant: EmbedVariant = "primary",
  options: EmbedOptions = {},
): EmbedBuilder {
  const embed = new EmbedBuilder(options);
  embed.setColor(embed.data.color ?? embedTheme.colors[variant]);

  if (!embed.data.footer) {
    embed.setFooter({ text: embedTheme.footer });
  }
  if (!embed.data.timestamp) {
    embed.setTimestamp();
  }

  return embed;
}
