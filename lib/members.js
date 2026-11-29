const { ChannelType, PermissionFlagsBits: P } = require("discord.js");

function summary(member) {
    return {
        id: member.id,
        name: member.displayName,
        username: member.user.username,
        avatar: member.displayAvatarURL({ size: 64 }),
        bot: member.user.bot,
        status: member.presence?.status || "offline",
        joinedAt: member.joinedTimestamp
    };
}

/** Searches the in-memory member cache. An empty query lists the newest members. */
function searchMembers(guild, query, limit = 25) {
    const q = String(query || "").trim().toLowerCase().slice(0, 100);
    const matches = [...guild.members.cache.filter(m =>
        !q || m.id === q ||
        m.user.username.toLowerCase().includes(q) ||
        m.displayName.toLowerCase().includes(q) ||
        (m.user.globalName || "").toLowerCase().includes(q)
    ).values()];

    matches.sort((a, b) => q
        ? a.displayName.localeCompare(b.displayName)
        : (b.joinedTimestamp || 0) - (a.joinedTimestamp || 0));

    return { total: matches.length, members: matches.slice(0, limit).map(summary) };
}

function details(member) {
    const timeoutUntil = member.communicationDisabledUntilTimestamp;
    return {
        ...summary(member),
        createdAt: member.user.createdTimestamp,
        boostingSince: member.premiumSinceTimestamp,
        timeoutUntil: timeoutUntil && timeoutUntil > Date.now() ? timeoutUntil : null,
        voiceChannel: member.voice.channel?.name || null,
        roles: [...member.roles.cache.values()]
            .filter(role => role.id !== member.guild.id)
            .sort((a, b) => b.comparePositionTo(a))
            .map(role => ({ name: role.name, color: role.color ? role.hexColor : null }))
    };
}

/** Who is in which voice channel, limited to channels the viewer can see. */
function voiceSnapshot(guild, viewer) {
    return [...guild.channels.cache.values()]
        .filter(c => c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice)
        .filter(c => c.members.size > 0 && c.permissionsFor(viewer)?.has(P.ViewChannel))
        .sort((a, b) => a.rawPosition - b.rawPosition)
        .map(channel => ({
            id: channel.id,
            name: channel.name,
            stage: channel.type === ChannelType.GuildStageVoice,
            limit: channel.userLimit || 0,
            members: [...channel.members.values()]
                .sort((a, b) => a.displayName.localeCompare(b.displayName))
                .map(m => ({
                    ...summary(m),
                    selfMute: Boolean(m.voice.selfMute),
                    serverMute: Boolean(m.voice.serverMute),
                    selfDeaf: Boolean(m.voice.selfDeaf),
                    serverDeaf: Boolean(m.voice.serverDeaf),
                    streaming: Boolean(m.voice.streaming),
                    camera: Boolean(m.voice.selfVideo),
                    audience: Boolean(m.voice.suppress) && channel.type === ChannelType.GuildStageVoice
                }))
        }));
}

module.exports = { searchMembers, details, voiceSnapshot };
