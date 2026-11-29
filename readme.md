
# Eypz Discord Stats Bot

A lightweight Discord statistics bot that displays live server and voice channel statistics directly in Voice Channel Status.

Built with Node.js and Discord.js v14. Supports Koyeb deployment with a built-in HTTP health endpoint.

## Features

- Live online member count
- Total server member count
- Live voice channel user count
- Active voice channel count
- Custom Discord emoji support
- Automatic statistics updates
- Configurable update interval
- Built-in HTTP health endpoint
- Koyeb deployment support
- Lightweight — no Express required

## Preview

The bot updates two voice channels:

**SERVER STATISTICS**
- Online members
- Total members

**VOICE STATISTICS**
- Users currently in voice channels
- Number of active voice channels

## Requirements

- Node.js 20 or newer
- Discord Bot Application
- Discord server with the bot added
- Required Discord permissions and Gateway Intents

## Installation

Clone the repository:

```bash
git clone YOUR_REPOSITORY_URL
cd YOUR_REPOSITORY_NAME
```

Install dependencies:

```bash
npm install
```

Create your environment file:

```bash
cp .env.example .env
```

On Windows CMD, use:

```cmd
copy .env.example .env
```

Edit `.env` and add your Discord configuration.

## Environment Variables

| Variable | Description |
|---|---|
| BOT_TOKEN | Discord bot token |
| GUILD_ID | Discord server ID |
| SERVER_STATS_CHANNEL_ID | Server statistics voice channel ID |
| VOICE_STATS_CHANNEL_ID | Voice statistics channel ID |
| ONLINE_EMOJI | Emoji for online members |
| MEMBERS_EMOJI | Emoji for total members |
| VC_USERS_EMOJI | Emoji for voice users |
| ACTIVE_VCS_EMOJI | Emoji for active voice channels |
| UPDATE_INTERVAL | Statistics update interval in milliseconds |
| PORT | HTTP server port |

## Discord Bot Configuration

Enable these Privileged Gateway Intents in the Discord Developer Portal:

- Server Members Intent
- Presence Intent

Required bot permissions:

- View Channels
- View Server Insights is not required
- Set Voice Channel Status

Make sure the bot can access both statistics voice channels.

## Run Locally

```bash
npm start
```

## Koyeb Deployment

1. Push your project to GitHub.
2. Create a new Koyeb Service.
3. Connect your GitHub repository.
4. Select the Buildpack builder.
5. Set the run command:

```bash
npm start
```

6. Configure environment variables in Koyeb.
7. Configure the exposed port as `8000` with HTTP protocol.
8. Deploy.

Health endpoint:

```text
/health
```

Expected response:

```text
Discord Stats Bot is running!
```

## Project Structure

```text
DC-STATS/
├── index.js
├── package.json
├── package-lock.json
├── .env
├── .env.example
└── README.md
```

## Important Notes

- Never share your Discord bot token.
- Never upload your `.env` file to GitHub.
- Add `.env` to `.gitignore`.
- The bot requires the appropriate Discord permissions.
- Custom emoji rendering in Voice Channel Status depends on Discord's support for that field.

## License

MIT License
