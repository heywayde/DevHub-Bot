# DevHub

DevHub is an open-source Discord bot project with two separately authenticated
Discord applications:

- `apps/main`: marketplace and other business features, including modmail.
- `apps/moderation`: a separately tokened moderation bot.
- `packages/shared`: common Discord loaders, setup command, and Prisma client.

Both bots use the same PostgreSQL database and server configuration. Run either
bot independently; they can also run at the same time.

## Requirements

- Node.js 20+
- PostgreSQL
- One Discord application per bot, each with the `bot` and `applications.commands`
  OAuth2 scopes

Copy `.env.example` to `.env`, set the database URL, and provide each bot's token
and application client ID. Invite the bots with the permissions their enabled
features require. The setup command needs the `Manage Server` permission.

## Install and initialize

```sh
npm install
npm run db:generate
npm run db:migrate
npm run build
```

`db:migrate` creates the initial development migration and applies it to the
PostgreSQL database in `DATABASE_URL`.

## Deploy and run

```sh
npm run deploy:main
npm run deploy:moderation
npm run start --workspace @devhub/main
npm run start --workspace @devhub/moderation
```

Set `MAIN_GUILD_ID` or `MOD_GUILD_ID` to deploy commands only to a test server
while developing; otherwise, commands are deployed globally. Deploying
globally can take time to appear in Discord.

## Server setup

The shared `/setup` command is available to members with `Manage Server`:

- `/setup channels` sets the marketplace, modmail category/log, and moderation
  log channels. Supply one or more options to update.
- `/setup roles` sets moderator, verified, client, and developer roles. Supply
  one or more options to update.
- `/setup show` displays the saved configuration.
- `/setup clear` clears one selected channel or role setting.

The bot apps have independent command and event directories. Put bot-specific
modules in `apps/main/src/commands` or `apps/main/src/events`, or their
`apps/moderation` equivalents. Command modules export `command`; event modules
export `event` with a `register(client)` function. Run `npm run build` after
adding or changing modules.
