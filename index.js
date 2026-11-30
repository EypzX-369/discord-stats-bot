require("dotenv").config();

const express = require("express");
const session = require("express-session");
const MemoryStore = require("memorystore")(session);
const crypto = require("node:crypto");
const {
    Client,
    GatewayIntentBits,
    ChannelType,
    Events
} = require("discord.js");
const { allowedUserIds, canUseDashboard } = require("./lib/access");
const { voiceSnapshot } = require("./lib/members");
const { registerRoutes } = require("./lib/routes");
const { setupCommands, registerCommands } = require("./lib/commands");

const app = express();
const PORT = Number(process.env.PORT) || 8000;

app.set("trust proxy", 1);
app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use(session({
    name: "eypzx.sid",
    secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex"),
    resave: false,
    saveUninitialized: false,
    store: new MemoryStore({ checkPeriod: 86400000 }),
    cookie: {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 1000 * 60 * 60 * 24
    }
}));

const CONFIG = {
    token: process.env.BOT_TOKEN,
    guildId: process.env.GUILD_ID,
    clientId: process.env.DISCORD_CLIENT_ID,
    clientSecret: process.env.DISCORD_CLIENT_SECRET,
    redirectUri: process.env.DISCORD_REDIRECT_URI,
    serverChannel: process.env.SERVER_STATS_CHANNEL_ID,
    voiceChannel: process.env.VOICE_STATS_CHANNEL_ID,
    interval: Math.max(10000, Number(process.env.UPDATE_INTERVAL) || 10000),
    emojis: {
        online: process.env.ONLINE_EMOJI || "🟢",
        members: process.env.MEMBERS_EMOJI || "👥",
        vcUsers: process.env.VC_USERS_EMOJI || "🎙️",
        activeVCs: process.env.ACTIVE_VCS_EMOJI || "🔊"
    }
};

const required = [
    "BOT_TOKEN", "GUILD_ID", "SERVER_STATS_CHANNEL_ID",
    "VOICE_STATS_CHANNEL_ID", "DISCORD_CLIENT_ID",
    "DISCORD_CLIENT_SECRET", "DISCORD_REDIRECT_URI", "SESSION_SECRET",
    "ALLOWED_USER_IDS"
];

for (const key of required) {
    if (!process.env[key]?.trim()) {
        console.error(`[CONFIG ERROR] Missing environment variable: ${key}`);
        process.exit(1);
    }
}

if (process.env.SESSION_SECRET.length < 32 || process.env.SESSION_SECRET.startsWith("REPLACE_")) {
    console.error("[CONFIG ERROR] SESSION_SECRET must be a random value of at least 32 characters.");
    process.exit(1);
}

if (!allowedUserIds().length || !allowedUserIds().every(id => /^\d{17,20}$/.test(id))) {
    console.error("[CONFIG ERROR] ALLOWED_USER_IDS must be Discord user IDs separated by commas.");
    process.exit(1);
}

if (!/^\d{17,20}$/.test(CONFIG.guildId) ||
    !/^\d{17,20}$/.test(CONFIG.serverChannel) ||
    !/^\d{17,20}$/.test(CONFIG.voiceChannel) ||
    !/^\d{17,20}$/.test(CONFIG.clientId)) {
    console.error("[CONFIG ERROR] One or more Discord IDs are invalid.");
    process.exit(1);
}

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildPresences,
        GatewayIntentBits.GuildVoiceStates
    ]
});

let latestStats = null;
let botReady = false;
let updating = false;
const eventHistory = [];
const sseClients = new Set();
const HISTORY_STEP = 5 * 60 * 1000;
let voiceTimer = null;

function addHistory(stats) {
    const point = {
        time: new Date().toISOString(),
        members: stats.members,
        online: stats.online,
        voiceUsers: stats.voiceUsers,
        activeVCs: stats.activeVCs
    };
    // One point per 5 minutes: at most 288 points for 24 hours.
    const last = eventHistory[eventHistory.length - 1];
    if (last && Date.now() - new Date(last.time).getTime() < HISTORY_STEP) return;
    eventHistory.push(point);
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    while (eventHistory.length && new Date(eventHistory[0].time).getTime() < cutoff) {
        eventHistory.shift();
    }
}

const getGuild = () => client.guilds.cache.get(CONFIG.guildId);

function sendEvent(response, name, data) {
    response.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
}

/** Returns the viewer if their stream may stay open, otherwise closes it. */
function liveViewer(stream) {
    const member = getGuild()?.members.cache.get(stream.userId);
    if (Date.now() < stream.expiresAt && canUseDashboard(member)) return member;
    sseClients.delete(stream);
    stream.response.end();
    return null;
}

function broadcastStats() {
    if (!latestStats) return;
    for (const stream of sseClients) {
        if (liveViewer(stream)) {
            sendEvent(stream.response, "stats", { stats: latestStats, history: eventHistory });
        }
    }
}

function sendVoice(stream) {
    const viewer = liveViewer(stream);
    if (viewer) sendEvent(stream.response, "voice", voiceSnapshot(viewer.guild, viewer));
}

/** Groups bursts of voice events into at most one push per second. */
function queueVoiceBroadcast() {
    if (voiceTimer || !sseClients.size) return;
    voiceTimer = setTimeout(() => {
        voiceTimer = null;
        for (const stream of sseClients) sendVoice(stream);
    }, 1000);
}

// Configure the two statistics voice channels on startup.
// Discord.js 14.19 does not expose SET_VOICE_CHANNEL_STATUS in every
// PermissionFlagsBits build, so use Discord's documented permission bit (1 << 48).
async function updateRoleOverwrite(channel, roleId, changes, reason) {
    const existing = channel.permissionOverwrites.cache.get(roleId);
    let allow = existing ? BigInt(existing.allow.bitfield) : 0n;
    let deny = existing ? BigInt(existing.deny.bitfield) : 0n;

    for (const [bit, value] of changes) {
        const mask = 1n << BigInt(bit);
        allow &= ~mask;
        deny &= ~mask;
        if (value === true) allow |= mask;
        if (value === false) deny |= mask;
    }

    const response = await fetch(
        `https://discord.com/api/v10/channels/${channel.id}/permissions/${roleId}`,
        {
            method: "PUT",
            headers: {
                Authorization: `Bot ${CONFIG.token}`,
                "Content-Type": "application/json",
                "X-Audit-Log-Reason": encodeURIComponent(reason)
            },
            body: JSON.stringify({ allow: allow.toString(), deny: deny.toString(), type: 0 })
        }
    );

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Permission update failed for #${channel.name} (${response.status}): ${errorText}`);
    }
}

async function configureStatsChannelPermissions(guild, channel) {
    const me = await guild.members.fetchMe();
    if (!me.permissions.has("ManageRoles")) {
        throw new Error("Bot needs Manage Roles (or Administrator) to configure statistics channel permissions.");
    }

    // Everyone can see the stats channels but cannot join them.
    await updateRoleOverwrite(
        channel,
        guild.id,
        [[10, true], [20, false]], // VIEW_CHANNEL allow, CONNECT deny
        "Configure EypzX statistics channel visibility"
    );

    // Explicitly allow the bot's highest role to set Voice Channel Status.
    // This permission controls who can SET the status, not who can view it.
    const botRole = me.roles.highest;
    if (botRole && botRole.id !== guild.id) {
        await updateRoleOverwrite(
            channel,
            botRole.id,
            [[48, true]], // SET_VOICE_CHANNEL_STATUS allow
            "Allow EypzX Stats Bot to update Voice Channel Status"
        );
    }

    console.log(`[PERMISSIONS] Configured #${channel.name}: @everyone can view/cannot connect; bot role can set voice status.`);
}

// Only write to Discord when the text changed (never on a timer).
// Rewriting identical text every second floods every connected client with
// gateway events; mobile clients drop/reorder them and show stale or missing
// statuses.
const lastWrite = new Map(); // channelId -> { status, at } (last confirmed write)
const expectedStatus = new Map(); // channelId -> status most recently sent (even if in flight)
let rateLimitedUntil = 0;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function setVoiceStatus(channelId, status) {
    const last = lastWrite.get(channelId);
    const now = Date.now();
    if (now < rateLimitedUntil) return;
    if (last && last.status === status) return; // no change: do not edit

    expectedStatus.set(channelId, status);
    for (let attempt = 0; attempt < 2; attempt++) {
        const response = await fetch(
            `https://discord.com/api/v10/channels/${channelId}/voice-status`,
            {
                method: "PUT",
                headers: {
                    Authorization: `Bot ${CONFIG.token}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ status })
            }
        );

        if (response.ok) {
            lastWrite.set(channelId, { status, at: Date.now() });
            return;
        }

        if (response.status === 429) {
            const body = await response.json().catch(() => ({}));
            const waitMs = Math.ceil(
                (Number(body.retry_after) || Number(response.headers.get("retry-after")) || 1) * 1000
            );
            console.warn(`[RATE LIMIT] Voice status for ${channelId}: waiting ${waitMs}ms`);
            if (attempt === 0 && waitMs <= 5000) {
                await sleep(waitMs);
                continue;
            }
            rateLimitedUntil = Date.now() + waitMs;
            return;
        }

        const errorText = await response.text();
        throw new Error(`Voice status failed (${response.status}): ${errorText}`);
    }
}

// Discord is known to clear a voice channel status when a channel becomes
// empty, and these channels are always empty. The REST channel object does not
// include the status, so read it through the gateway instead:
//  - VOICE_CHANNEL_STATUS_UPDATE events are logged for our two channels
//  - opcode 43 "Request Channel Info" asks Discord what it holds (CHANNEL_INFO)
// If the status is missing/different, drop the cache so the next update cycle
// rewrites it. The logs show whether the SERVER lost the status or only mobile
// clients failed to display it.
const statsChannelIds = () => new Set([CONFIG.serverChannel, CONFIG.voiceChannel]);

function checkServerStatus(source, channelId, status) {
    if (!statsChannelIds().has(channelId)) return;
    const expected = expectedStatus.get(channelId);
    if (expected === undefined) return;
    if (status !== expected) {
        console.warn(`[VERIFY] (${source}) ${channelId} status on Discord is ${JSON.stringify(status)}, expected ${JSON.stringify(expected)}. Will rewrite.`);
        lastWrite.delete(channelId);
    } else if (source !== "event") {
        console.log(`[VERIFY] (${source}) ${channelId} status OK on Discord.`);
    }
}

client.on(Events.Raw, packet => {
    if (packet.t === "VOICE_CHANNEL_STATUS_UPDATE" && packet.d?.guild_id === CONFIG.guildId) {
        checkServerStatus("event", packet.d.id, packet.d.status ?? null);
    } else if (packet.t === "CHANNEL_INFO" && packet.d?.guild_id === CONFIG.guildId) {
        for (const channel of packet.d.channels || []) {
            checkServerStatus("channel-info", channel.id, channel.status ?? null);
        }
    }
});

function requestChannelInfo() {
    const guild = getGuild();
    if (!guild) return;
    try {
        guild.shard.send({ op: 43, d: { guild_id: guild.id, fields: ["status"] } });
    } catch (error) {
        console.error("[VERIFY ERROR]", error.message);
    }
}

async function updateStatistics() {
    if (updating || !botReady) return;
    updating = true;

    try {
        const guild = await client.guilds.fetch(CONFIG.guildId);

        const presences = guild.presences.cache;
        const statusCounts = { online: 0, idle: 0, dnd: 0, offline: 0 };
        for (const presence of presences.values()) {
            const member = guild.members.cache.get(presence.userId);
            if (!member || member.user.bot) continue;
            const status = presence.status;
            if (statusCounts[status] !== undefined) statusCounts[status]++;
        }

        const humanMembers = guild.members.cache.filter(member => !member.user.bot);
        const botMembers = guild.members.cache.filter(member => member.user.bot);

        const voiceChannels = guild.channels.cache.filter(channel =>
            channel.type === ChannelType.GuildVoice ||
            channel.type === ChannelType.GuildStageVoice
        );

        let voiceUsers = 0;
        let activeVCs = 0;
        let streaming = 0;
        let cameras = 0;
        const voiceBreakdown = [];

        for (const channel of voiceChannels.values()) {
            const humans = channel.members.filter(member => !member.user.bot);
            voiceUsers += humans.size;
            if (humans.size > 0) activeVCs++;
            for (const member of humans.values()) {
                if (member.voice.streaming) streaming++;
                if (member.voice.selfVideo) cameras++;
            }
            if (humans.size > 0) {
                voiceBreakdown.push({ name: channel.name, users: humans.size });
            }
        }

        voiceBreakdown.sort((a, b) => b.users - a.users);

        const stats = {
            guildName: guild.name,
            guildIcon: guild.iconURL({ size: 128 }),
            members: guild.memberCount,
            humans: humanMembers.size,
            bots: botMembers.size,
            online: statusCounts.online,
            idle: statusCounts.idle,
            dnd: statusCounts.dnd,
            offline: Math.max(0, guild.memberCount - botMembers.size -
                statusCounts.online - statusCounts.idle - statusCounts.dnd),
            voiceUsers,
            activeVCs,
            totalVoiceChannels: voiceChannels.size,
            streaming,
            cameras,
            boosts: guild.premiumSubscriptionCount || 0,
            boostTier: guild.premiumTier,
            roles: guild.roles.cache.size,
            textChannels: guild.channels.cache.filter(c => c.type === ChannelType.GuildText).size,
            voiceBreakdown,
            updatedAt: new Date().toISOString(),
            botLatency: client.ws.ping
        };

        latestStats = stats;
        addHistory(stats);

        const serverStatus =
            `${CONFIG.emojis.online} ${stats.online.toLocaleString()} Online   ` +
            `${CONFIG.emojis.members} ${stats.members.toLocaleString()} Members`;
        const voiceStatus =
            `${CONFIG.emojis.vcUsers} ${stats.voiceUsers} VC Users   ` +
            `${CONFIG.emojis.activeVCs} ${stats.activeVCs} Active VCs`;

        broadcastStats();

        // Sequential, not parallel, to stay well inside Discord's rate limits.
        await setVoiceStatus(CONFIG.serverChannel, serverStatus);
        await setVoiceStatus(CONFIG.voiceChannel, voiceStatus);

        console.log(`[UPDATED] Online: ${stats.online} | Members: ${stats.members} | VC Users: ${stats.voiceUsers} | Active VCs: ${stats.activeVCs}`);
    } catch (error) {
        console.error("[STATS ERROR]", error);
    } finally {
        updating = false;
    }
}

/** Checks the signed-in user's CURRENT server permissions on every request. */
async function requireDashboardAccess(req, res, next) {
    if (!req.session.user) {
        return res.status(401).json({ error: "Please sign in with an authorized Discord account." });
    }
    if (!botReady) return res.status(503).json({ error: "The bot is still starting." });
    try {
        const guild = getGuild();
        const member = await guild.members.fetch(req.session.user.id).catch(() => null);
        if (!canUseDashboard(member)) {
            return res.status(401).json({ error: "You no longer have access to this dashboard." });
        }
        req.guild = guild;
        req.member = member;
        next();
    } catch (error) {
        next(error);
    }
}

app.get("/health", (_req, res) => {
    res.status(200).send("EypzX Discord Stats Bot is running.");
});

app.get("/auth/discord", (req, res) => {
    const state = crypto.randomBytes(24).toString("hex");
    req.session.oauthState = state;

    const params = new URLSearchParams({
        client_id: CONFIG.clientId,
        redirect_uri: CONFIG.redirectUri,
        response_type: "code",
        scope: "identify",
        state
    });

    res.redirect(`https://discord.com/oauth2/authorize?${params.toString()}`);
});

app.get("/auth/callback", async (req, res) => {
    try {
        const { code, state, error } = req.query;
        if (error) return res.status(400).send("Discord authorization was cancelled.");
        if (!code || !state || state !== req.session.oauthState) {
            return res.status(400).send("Invalid OAuth state. Please try signing in again.");
        }
        delete req.session.oauthState;
        if (!botReady) return res.status(503).send("The bot is still starting. Try again in a moment.");

        const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                client_id: CONFIG.clientId,
                client_secret: CONFIG.clientSecret,
                grant_type: "authorization_code",
                code,
                redirect_uri: CONFIG.redirectUri
            })
        });

        const tokenData = await tokenResponse.json();
        if (!tokenResponse.ok || !tokenData.access_token) {
            console.error("[OAUTH TOKEN ERROR]", tokenData);
            return res.status(401).send("Discord login failed. Check OAuth configuration.");
        }

        const userResponse = await fetch("https://discord.com/api/users/@me", {
            headers: { Authorization: `Bearer ${tokenData.access_token}` }
        });
        if (!userResponse.ok) throw new Error("Could not retrieve Discord user.");
        const user = await userResponse.json();

        const member = await getGuild().members.fetch(user.id).catch(() => null);

        if (!canUseDashboard(member)) {
            return res.status(403).send(
                "Access denied. Your Discord ID must be on the allowed list, and you need Manage Server or Administrator permission in this server."
            );
        }

        // New session ID after login prevents session fixation.
        req.session.regenerate(regenerateError => {
            if (regenerateError) return res.status(500).send("Could not start a session.");
            req.session.user = {
                id: user.id,
                username: user.username,
                globalName: user.global_name || user.username,
                avatar: user.avatar,
                mfa: Boolean(user.mfa_enabled)
            };
            req.session.csrfToken = crypto.randomBytes(32).toString("hex");
            req.session.save(() => res.redirect("/"));
        });
    } catch (error) {
        console.error("[OAUTH ERROR]", error);
        res.status(500).send("Discord authentication failed. Please try again.");
    }
});

app.post("/auth/logout", (req, res) => {
    for (const stream of sseClients) {
        if (stream.sessionId === req.sessionID) {
            sseClients.delete(stream);
            stream.response.end();
        }
    }
    req.session.destroy(() => {
        res.clearCookie("eypzx.sid");
        res.redirect("/");
    });
});

app.get("/api/me", (req, res, next) => {
    if (!req.session.user) return res.json({ authenticated: false });
    requireDashboardAccess(req, res, next);
}, (req, res) => {
    res.json({ authenticated: true, user: req.session.user, csrfToken: req.session.csrfToken });
});

app.get("/api/stats", requireDashboardAccess, (_req, res) => {
    if (!latestStats) return res.status(503).json({ error: "Statistics are still loading." });
    res.json({ stats: latestStats, history: eventHistory });
});

app.get("/api/events", requireDashboardAccess, (req, res) => {
    res.set({
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no"
    });
    res.flushHeaders?.();

    const stream = {
        response: res,
        userId: req.member.id,
        sessionId: req.sessionID,
        expiresAt: new Date(req.session.cookie.expires).getTime()
    };
    sseClients.add(stream);

    if (latestStats) sendEvent(res, "stats", { stats: latestStats, history: eventHistory });
    sendVoice(stream);

    const keepAlive = setInterval(() => {
        if (liveViewer(stream)) res.write(": keep-alive\n\n");
        else clearInterval(keepAlive);
    }, 25000);
    req.on("close", () => {
        clearInterval(keepAlive);
        sseClients.delete(stream);
    });
});

registerRoutes(app, {
    requireAccess: requireDashboardAccess,
    allowedOrigin: new URL(CONFIG.redirectUri).origin
});

app.get("/", (_req, res) => {
    res.sendFile(require("node:path").join(__dirname, "public", "index.html"));
});
app.use("/assets", express.static(require("node:path").join(__dirname, "public")));

const httpServer = app.listen(PORT, "0.0.0.0", () => {
    console.log(`[HTTP] Dashboard listening on port ${PORT}`);
});

setupCommands(client, { guildId: CONFIG.guildId, getStats: () => latestStats });

client.on(Events.VoiceStateUpdate, (_before, after) => {
    if (after.guild.id === CONFIG.guildId) queueVoiceBroadcast();
});

client.once(Events.ClientReady, async readyClient => {
    console.log(`[DISCORD] Logged in as ${readyClient.user.tag}`);

    try {
        const guild = await client.guilds.fetch(CONFIG.guildId);
        for (const [label, id] of [
            ["SERVER STATISTICS", CONFIG.serverChannel],
            ["VOICE STATISTICS", CONFIG.voiceChannel]
        ]) {
            const channel = await guild.channels.fetch(id);
            if (!channel || channel.type !== ChannelType.GuildVoice) {
                throw new Error(`${label} must be an accessible normal voice channel.`);
            }
            await configureStatsChannelPermissions(guild, channel);
        }

        console.log("[DISCORD] Loading members and presences...");
        await guild.members.fetch({ withPresences: true });
        await guild.channels.fetch();

        botReady = true;

        // Registered separately so a failure here does not stop the statistics.
        registerCommands(guild)
            .then(() => console.log("[DISCORD] Slash commands registered."))
            .catch(error => console.error("[COMMAND REGISTRATION ERROR]", error.message));
        await updateStatistics();
        setInterval(updateStatistics, CONFIG.interval);
        setInterval(requestChannelInfo, 30000);
        console.log(`[DISCORD] Stats updates every ${CONFIG.interval / 1000}s`);
    } catch (error) {
        console.error("[STARTUP ERROR]", error);
    }
});

client.login(CONFIG.token).catch(error => {
    console.error("[DISCORD LOGIN ERROR]", error);
});

function shutdown() {
    console.log("Shutting down...");
    for (const stream of sseClients) stream.response.end();
    client.destroy();
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
