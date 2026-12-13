import type {
  ChatInputCommandInteraction,
  Client,
  Collection,
  SlashCommandBuilder,
  SlashCommandSubcommandsOnlyBuilder,
} from "discord.js";

export interface BotCommand {
  data: SlashCommandBuilder | SlashCommandSubcommandsOnlyBuilder;
  execute(interaction: ChatInputCommandInteraction): Promise<void> | void;
}

export interface BotEventModule {
  register(client: DevHubClient): void;
}

export interface DevHubClient extends Client {
  commands: Collection<string, BotCommand>;
}
