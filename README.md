# DevHub

DevHub is an open-source Discord bot project with two separately authenticated
Discord applications:

- `apps/main`: marketplace and other business features, including modmail.
- `apps/moderation`: a separately tokened moderation bot.
- `packages/shared`: common Discord loaders, setup command, and shared utilities.

Both bots use the same PostgreSQL database and server configuration. Run either
bot independently; they can also run at the same time.
Each bot rotates through a small set of DevHub-themed Watching and Playing
activities after connecting.

## Requirements

- Node.js 20+
- PostgreSQL
- One Discord application per bot, each with the `bot` and `applications.commands`
  OAuth2 scopes

Copy `.env.example` to `.env`, set the database URL, and provide each bot's token
and application client ID. Set `SUPPORT_GUILD_ID` to the single server where
Modmail tickets will be created. Invite the bots with the permissions their
enabled features require. The setup command needs the `Manage Server`
permission.

Set initial Modmail defaults in the root `config.json`. Each entry in
`modmail.categories` defines a category's channel, support role, and issue
choices; `modmail.pingRoleIds` remains available for legacy ticket notifications.
Database values configured with `/setup` override these defaults for the
support guild.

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
npm start
npm run start:moderation
```

`npm start` runs the built main bot; `npm run start:moderation` runs the built
moderation bot. Run `npm run build` first after changing source.

For development, use `npm run dev` for the main bot or
`npm run dev:mod` (alias: `npm run dev:moderation`) for the moderation bot.
These watch their source, rebuild, deploy that bot's slash commands, and restart
it after changes. Set `MAIN_GUILD_ID` or `MOD_GUILD_ID` to deploy only to a test
server while developing; otherwise, command updates are deployed globally and
can take time to appear in Discord.

## Server setup

The shared `/setup` command is available to members with `Manage Server`:

- `/setup channels` sets the marketplace, modmail category/log, and moderation
  log channels, category-specific marketplace channels, and scam-review channel.
  Supply one or more options (`marketplace-hiring`, `marketplace-for-hire`,
  `marketplace-assets`, or `scam-review`) to update.
- `/setup roles` sets moderator, verified, client, and developer roles. Supply
  one or more options to update.
- `/setup modmail category:<category> channel:<channel> support-role:<role>`
  sets the staff-only parent channel and support team for a ticket category.
- `/setup show` displays the saved configuration.
- `/setup clear` clears one selected channel or role setting.

The bot apps have independent command and event directories. Put bot-specific
modules in `apps/main/src/commands` or `apps/main/src/events`, or their
`apps/moderation` equivalents. Command modules export `command`; event modules
export `event` with a `register(client)` function. Run `npm run build` after
adding or changing modules.

## Shared utilities

Common infrastructure lives in `packages/shared/src`:

- `db/client.ts` exports the singleton Prisma client.
- `guild/config.ts` provides typed helpers to read, create, update, and clear
  server configuration.
- `embeds/theme.ts` exports `createEmbed` and the shared `embedTheme`.
- `logger/index.ts` exports colored scoped loggers with context, debug, info,
  success, warn, and error levels.

Import these through `@devhub/shared`; both bots use the same implementations
and configuration database.

## Moderation bot

The separately authenticated `apps/moderation` bot uses `MOD_BOT_TOKEN` and
`MOD_CLIENT_ID` and shares the PostgreSQL `GuildConfig` and `ModCase` models.
Configure its moderator role and moderation log channel with `/setup roles`
and `/setup channels`. Members with `Manage Server` or `Administrator` can
manage moderation commands; other staff must have the configured moderator
role. Each command also has a Discord default permission corresponding to the
action, so grant the matching permission to the staff who need to invoke it.

The moderation commands are `/warn`, `/timeout`, `/kick`, `/ban`, `/unban`,
`/purge`, `/case`, `/history`, and `/reason`. Timeout durations accept seconds,
minutes, hours, or days (for example `10m`, `1h`, or `7d`) up to Discord's
28-day limit. Ban accepts a member mention or raw user ID; purge deletes at
most 100 recent messages and skips messages older than 14 days.

Enable the **Server Members Intent** in the moderation bot's Discord Developer
Portal settings. Give it the moderation permissions it needs (Moderate Members,
Kick Members, Ban Members, Manage Messages) and access to the configured log
channel. Hierarchy checks still require the bot's highest role to be above
moderation targets.

## Modmail

The main bot accepts support requests by DM and keeps the initial messages and
attachments while the user selects a category, issue, and confirms opening a
ticket. It creates a public thread in the configured category parent channel,
notifies that category's support role, and relays user and staff messages
between the thread and the user's DMs. Configure all seven category channels
and roles with `/setup modmail`; configure the transcript log with
`/setup channels modmail-logs:<channel>`.

Each parent channel must be staff-only: public threads inherit their parent's
visibility. The configured support role must be able to view the parent and
send messages in its threads. The main bot needs `View Channel`, `Send
Messages`, `Read Message History`, `Create Public Threads`, `Send Messages in
Threads`, and `Manage Threads` in each parent channel. Enable the Discord
Message Content privileged intent for the main bot in the Developer Portal;
it is required to relay staff messages written directly in ticket threads.

The first authorized staff member to reply in a ticket thread (or use `/reply`)
automatically claims it. Staff can also use `/claim`, `/transfer`, and
`/unclaim` to manage ownership; `/transfer` takes a `member` option. Only the
claimant or a server moderator can transfer or unclaim a claimed ticket.
`/reply` accepts a message and optional anonymity setting; `/close` accepts an
optional reason and saves Markdown and HTML transcripts, notifies the user, and
locks/archives the thread. Only the category's support role and server-level
moderators can claim, reply, or close a ticket.

Each user message in an open ticket pings its current claimant, or the category
support role while unclaimed. Relays are saved in a Prisma outbox with message
checkpoints, so pending deliveries are retried and missed messages are recovered
from Discord history when the main bot starts.

`ModmailTicket` records ticket state, `ModmailBlock` records users who cannot
open tickets, and `ModCase` records are counted in the ticket's starter embed.
Apply the current Prisma migrations with `npm run db:migrate`, then regenerate
the Prisma client and build:

```sh
npm run db:generate
npm run build
```

## Marketplace and scam reports

Configure marketplace channels and the staff-only scam-review channel with
`/setup channels`. `/setup channels marketplace:<channel>` remains a fallback
when a category-specific listing channel is not set. The main bot needs
`Send Messages` and `Embed Links` in each configured channel.

Use `/listing create category:<hiring|for_hire|asset>` to open the listing form.
New listings enter the post approval queue before publication. Approved listings
include database-backed status and a configured repost cooldown. Authors and
configured moderators can bump or close a listing through its buttons or
`/listing bump` and `/listing close`; listing IDs are shown in each post footer.
The Report button opens a form that queues an unverified report for staff.

`/scamreport` submits a target ID, summary, and evidence URL to the configured
review channel. Moderators can verify or dismiss reports from the review card.
`/scamcheck` accepts either a selected user or raw user ID and displays the
latest report states, verified report count, evidence, and vouch total.
`/vouch` blocks self-vouches and allows one vouch per reviewer per 24 hours;
the same reviewer cannot vouch for the same target twice.

### DM post submissions

Members run `/post` in the support server and complete the form in DMs. The flow
supports Looking for Devs, For Hire, Sell Creations, Roblox Advertising, and
Looking for Investment. For Hire options are based on the member's configured
application roles. Posts include a title, detailed description, up to four
payment methods and rates, a payment agreement, and optional reference files or
HTTP/HTTPS links.

The form state is held in memory only, expires after 10 minutes of inactivity,
and is never saved as a draft. Submitted posts are saved as pending and sent to
the approval channel configured by `posting.reviewChannelId` in `config.json`.
Approvers configured in `posting.approverRoleIds` can approve or reject the
review card; approved posts are published to their configured Marketplace
category channel. Members can use `/repost` or the DM menu to preview and repost
their approved posts after the cooldown in `posting.repostCooldownHours` elapses.
The same approval queue is used by `/listing create`.

## Role applications

Members run `/apply` in the support server and complete the application in DMs.
Applicants choose an available next tier, describe their experience, and submit
at least two work examples (uploaded files and/or HTTP/HTTPS links). Applications
are sent to the configured source-code review channel with Approve and Decline
buttons. Declining requires a reason, which is saved and sent to the applicant
in a formatted DM. Only the reviewer roles configured in
`apps/main/src/config/applications.ts` can use those buttons. Approval assigns
the requested tier and removes the immediately previous tier role, if present.

Set the `applications.roleTracks[].tierRoleIds` values in `config.json` for
each Beginner, Professional, and Advanced role. The six default tracks are
Scripter, Programmer, Builder, UI/UX, Video Editor, and Modeller. Configure the
review channel and reviewer role IDs in `applications.reviewChannelId` and
`applications.reviewerRoleIds` in the same file. Set unused tier IDs to `null`.
The bot needs access to the review channel, permission to send embeds, and
Manage Roles with its highest role above the application roles.

Apply the new database migration and regenerate Prisma Client before starting
the bot:

```sh
npx prisma migrate deploy
npm run db:generate
npm run build
```
