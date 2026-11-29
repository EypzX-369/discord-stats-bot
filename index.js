
require("dotenv").config();

const http = require("node:http");

const {
    Client,
    GatewayIntentBits,
    ChannelType,
    Events
} = require("discord.js");



const PORT = Number(process.env.PORT) || 8000;

const server = http.createServer((req, res) => {
    if (req.url === "/health" || req.url === "/") {
        res.writeHead(200, {
            "Content-Type": "text/plain"
        });

        return res.end("Discord Stats Bot is running!");
    }

    res.writeHead(404);
    res.end("Not Found");
});

server.listen(PORT, "0.0.0.0", () => {
    console.log(`[HTTP] Server running on port ${PORT}`);
});



const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildPresences,
        GatewayIntentBits.GuildVoiceStates
    ]
});



const CONFIG = {
    token: process.env.BOT_TOKEN,
    guildId: process.env.GUILD_ID,

    serverChannel: process.env.SERVER_STATS_CHANNEL_ID,
    voiceChannel: process.env.VOICE_STATS_CHANNEL_ID,

    interval: Math.max(
        15000,
        Number(process.env.UPDATE_INTERVAL) || 30000
    ),

    emojis: {
        online: process.env.ONLINE_EMOJI || "🟢",
        members: process.env.MEMBERS_EMOJI || "👥",
        vcUsers: process.env.VC_USERS_EMOJI || "🎙️",
        activeVCs: process.env.ACTIVE_VCS_EMOJI || "🔊"
    }
};

const lastStatuses = new Map();

let updating = false;



function validateConfig() {
    const required = [
        "BOT_TOKEN",
        "GUILD_ID",
        "SERVER_STATS_CHANNEL_ID",
        "VOICE_STATS_CHANNEL_ID"
    ];

    for (const key of required) {
        if (!process.env[key]?.trim()) {
            throw new Error(`Missing .env variable: ${key}`);
        }
    }

    if (
        !/^\d{17,20}$/.test(CONFIG.guildId) ||
        !/^\d{17,20}$/.test(CONFIG.serverChannel) ||
        !/^\d{17,20}$/.test(CONFIG.voiceChannel)
    ) {
        throw new Error("Invalid Discord ID in .env");
    }

    if (CONFIG.serverChannel === CONFIG.voiceChannel) {
        throw new Error("Both statistics channels must be different.");
    }
}



async function validateChannels(guild) {
    const channels = [
        {
            name: "SERVER STATISTICS",
            id: CONFIG.serverChannel
        },
        {
            name: "VOICE STATISTICS",
            id: CONFIG.voiceChannel
        }
    ];

    for (const item of channels) {
        const channel = await guild.channels.fetch(item.id);

        if (!channel) {
            throw new Error(`${item.name}: Channel not found.`);
        }

        console.log(
            `${item.name}: ${channel.name} | Type: ${channel.type}`
        );

        if (channel.type !== ChannelType.GuildVoice) {
            throw new Error(
                `${item.name} must be a normal voice channel.`
            );
        }
    }

    console.log("Both statistics channels validated!");
}



async function setVoiceStatus(channelId, status) {
    if (lastStatuses.get(channelId) === status) {
        return;
    }

    const response = await fetch(
        `https://discord.com/api/v10/channels/${channelId}/voice-status`,
        {
            method: "PUT",

            headers: {
                Authorization: `Bot ${CONFIG.token}`,
                "Content-Type": "application/json"
            },

            body: JSON.stringify({
                status: status
            })
        }
    );

    if (!response.ok) {
        const error = await response.text();

        throw new Error(
            `Voice status failed (${response.status}): ${error}`
        );
    }

    lastStatuses.set(channelId, status);
}



async function updateStatistics() {
    if (updating) return;

    updating = true;

    try {
        const guild = await client.guilds.fetch(CONFIG.guildId);

       
        const totalMembers = guild.memberCount;

        
        const onlineMembers = guild.presences.cache.filter(
            presence => {
                const member = guild.members.cache.get(
                    presence.userId
                );

                return (
                    member &&
                    !member.user.bot &&
                    presence.status === "online"
                );
            }
        ).size;

     
        const voiceChannels = guild.channels.cache.filter(
            channel =>
                channel.type === ChannelType.GuildVoice ||
                channel.type === ChannelType.GuildStageVoice
        );

        let voiceUsers = 0;
        let activeVCs = 0;

        for (const channel of voiceChannels.values()) {
            const humanMembers = channel.members.filter(
                member => !member.user.bot
            );

            voiceUsers += humanMembers.size;

            if (humanMembers.size > 0) {
                activeVCs++;
            }
        }

       
        const serverStatus =
            `${CONFIG.emojis.online} ${onlineMembers.toLocaleString()} Online   ` +
            `${CONFIG.emojis.members} ${totalMembers.toLocaleString()} Members`;

       
        const voiceStatus =
            `${CONFIG.emojis.vcUsers} ${voiceUsers} VC Users   ` +
            `${CONFIG.emojis.activeVCs} ${activeVCs} Active VCs`;

        
        await Promise.all([
            setVoiceStatus(
                CONFIG.serverChannel,
                serverStatus
            ),

            setVoiceStatus(
                CONFIG.voiceChannel,
                voiceStatus
            )
        ]);

        console.log(
            `[UPDATED] Online: ${onlineMembers} | Members: ${totalMembers} | VC Users: ${voiceUsers} | Active VCs: ${activeVCs}`
        );

    } catch (error) {
        console.error("[STATS ERROR]", error);
    } finally {
        updating = false;
    }
}



client.once(Events.ClientReady, async readyClient => {
    console.log(`Logged in as ${readyClient.user.tag}`);

    try {
        const guild = await client.guilds.fetch(CONFIG.guildId);

       
        await validateChannels(guild);

      
        console.log("Loading members and presences...");

        await guild.members.fetch({
            withPresences: true
        });

        console.log("Member and presence cache loaded.");

        await updateStatistics();

    
        setInterval(
            updateStatistics,
            CONFIG.interval
        );

        console.log(
            `Statistics bot running. Update interval: ${CONFIG.interval / 1000}s`
        );

    } catch (error) {
        console.error("[STARTUP ERROR]", error);
    }
});


try {
    validateConfig();

    client.login(CONFIG.token).catch(error => {
        console.error("[LOGIN ERROR]", error);
    });

} catch (error) {
    console.error("[CONFIG ERROR]", error.message);
    process.exit(1);
}
