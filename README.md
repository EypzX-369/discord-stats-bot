# EypzX Discord Stats Bot + Web Dashboard

A Discord.js v14 statistics bot with a live web dashboard, Discord OAuth2 login, and the original two voice-channel status counters.

## Features

- Discord OAuth2 sign-in (`identify`)
- Dashboard access restricted to members of the configured server who have **Manage Server** or **Administrator**
- Live member, online, voice-user and active-voice-channel counts
- Idle, Do Not Disturb and offline counts
- Server boosts and boost tier
- Screen-sharing and camera counts
- Voice-channel activity breakdown
- 24-hour in-memory activity chart (one point every 5 minutes)
- Bot gateway latency, role count and channel counts
- Server-Sent Events for live dashboard updates
- Original `SERVER_STATS_CHANNEL_ID` and `VOICE_STATS_CHANNEL_ID` voice-status updates retained
- Koyeb-compatible HTTP health endpoint at `/health`
- Live voice view with mute, deafen, stream and camera labels
- Member search with profile details
- Timeout, remove timeout, kick and ban from the dashboard
- `/stats`, `/serverinfo` and `/userinfo` slash commands

## 1. Discord bot setup

In the Discord Developer Portal, open your bot application and enable:
- Server Members Intent
- Presence Intent

Invite the bot with the `bot` and `applications.commands` scopes, and permission to view channels and set voice channel status. For moderation, also grant **Timeout Members**, **Kick Members** and **Ban Members**, and place the bot's role above the roles it should moderate. Make sure it can access both configured statistics voice channels.

## 2. Discord OAuth2 setup

In the same Discord application:
1. Open **OAuth2**.
2. Add this exact redirect URL (replace the hostname with your deployed Koyeb app):
   `https://YOUR-KOYEB-APP.koyeb.app/auth/callback`
3. Copy the Application ID and Client Secret into the environment variables below.

Sign-in requests only `identify`. The bot checks the user's permissions in your server.

## 3. Local setup

```bash
npm install
```

Copy `.env.example` to `.env`, fill in all values, then run:

```bash
npm start
```

Open `http://localhost:8000`.

## 4. Environment variables

| Variable | Description |
|---|---|
| `BOT_TOKEN` | Discord bot token |
| `GUILD_ID` | Target Discord server ID |
| `SERVER_STATS_CHANNEL_ID` | First statistics voice channel |
| `VOICE_STATS_CHANNEL_ID` | Second statistics voice channel |
| `DISCORD_CLIENT_ID` | Discord application/client ID |
| `DISCORD_CLIENT_SECRET` | Discord OAuth2 client secret |
| `DISCORD_REDIRECT_URI` | Exact OAuth callback URL |
| `SESSION_SECRET` | Random session signing secret, at least 32 characters |
| `ONLINE_EMOJI` | Emoji for online count |
| `MEMBERS_EMOJI` | Emoji for member count |
| `VC_USERS_EMOJI` | Emoji for voice user count |
| `ACTIVE_VCS_EMOJI` | Emoji for active voice channels |
| `ALLOWED_USER_IDS` | Discord user IDs allowed to use the website, separated by commas |
| `UPDATE_INTERVAL` | Update interval in milliseconds (minimum 15000) |
| `PORT` | HTTP port; Koyeb commonly supplies this |
| `NODE_ENV` | Set to `production` on Koyeb |

## 5. Koyeb deployment

- Builder: **Buildpack**
- Build command: `npm install` (or leave the default)
- Run command: `npm start`
- Exposed port: `8000`
- Protocol: `HTTP`
- Health check path: `/health`

Add all `.env` values as Koyeb environment variables. Set `DISCORD_REDIRECT_URI` to the public Koyeb URL followed by `/auth/callback`.

### Important: generate and commit the lockfile

Koyeb's Node.js buildpack requires a package manager lockfile. Before pushing:

```bash
npm install
git add package.json package-lock.json
git commit -m "Add dashboard and dependency lockfile"
git push
```

Do not commit `.env`.

## Access control

The dashboard is limited to users listed in `ALLOWED_USER_IDS` who are also server members with **Manage Server** or **Administrator**, checked on every request and live update. Restart the bot after changing the list.

Moderation additionally requires the matching permission (Timeout, Kick or Ban Members), a higher role than the target, and a bot role above the target. The owner, yourself and the bot cannot be targeted. If the server requires 2FA for moderation, the dashboard does too. Actions are limited to 10 per minute per moderator, and each reason is written to Discord's audit log with the moderator's name.

## Storage and limitations

- Dashboard history is held in memory and resets when the service restarts or redeploys. It is a rolling in-memory 24-hour chart, not permanent analytics storage.
- Sessions are held in an in-memory session store and are cleared when the service restarts. For larger production deployments, use a persistent session store.
- Presence counts depend on Discord's presence cache and enabled privileged intents. Discord may not provide every member's presence at all times.
- Custom animated emoji rendering in Discord Voice Channel Status is controlled by Discord's support for that field.
- Only the dashboard routes are protected; `/health` is intentionally public for Koyeb health checks.

## Project structure

```text
.
├── index.js
├── package.json
├── .env.example
├── .gitignore
├── README.md
├── lib/
│   ├── access.js
│   ├── commands.js
│   ├── members.js
│   └── routes.js
├── public/
│   ├── index.html
│   ├── panels.css
│   └── panels.js
└── test/
    └── features.test.js
```
