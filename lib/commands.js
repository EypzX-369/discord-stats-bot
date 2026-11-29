const {
    SlashCommandBuilder, EmbedBuilder, ChannelType, MessageFlags, Events
} = require("discord.js");
const { details } = require("./members");

const COLOR = 0x9874ff;
const stamp = ms => (ms ? `<t:${Math.floor(ms / 1000)}:D> (<t:${Math.floor(ms / 1000)}:R>)` : "Unknown");

const commands = [
    new SlashCommandBuilder().setName("stats").setDescription("Show live server statistics"),
    new SlashCommandBuilder().setName("serverinfo").setDescription("Show information about this server"),
    new SlashCommandBuilder().setName("userinfo").setDescription("Show information about a member")
        .addUserOption(o => o.setName("user").setDescription("Member (defaults to you)"))
].map(command => command.toJSON());

function statsEmbed(s) {
    return new EmbedBuilder().setColor(COLOR).setTitle(`${s.guildName} • Live stats`).addFields(
        { name: "Members", value: `${s.members}`, inline: true },
        { name: "Online", value: `${s.online}`, inline: true },
        { name: "Idle / DND", value: `${s.idle} / ${s.dnd}`, inline: true },
        { name: "VC users", value: `${s.voiceUsers}`, inline: true },
        { name: "Active VCs", value: `${s.activeVCs}`, inline: true },
        { name: "Streaming / Camera", value: `${s.streaming} / ${s.cameras}`, inline: true }
    ).setTimestamp(new Date(s.updatedAt));
}

function serverEmbed(guild) {
    const count = type => guild.channels.cache.filter(c => c.type === type).size;
    return new EmbedBuilder().setColor(COLOR).setTitle(guild.name)
        .setThumbnail(guild.iconURL({ size: 256 })).addFields(
            { name: "Owner", value: `<@${guild.ownerId}>`, inline: true },
            { name: "Members", value: `${guild.memberCount}`, inline: true },
            { name: "Roles", value: `${guild.roles.cache.size - 1}`, inline: true },
            { name: "Text / Voice", value: `${count(ChannelType.GuildText)} / ${count(ChannelType.GuildVoice)}`, inline: true },
            { name: "Boosts", value: `${guild.premiumSubscriptionCount || 0} (level ${guild.premiumTier})`, inline: true },
            { name: "Created", value: stamp(guild.createdTimestamp) }
        );
}

function userEmbed(member) {
    const d = details(member);
    let roles = "";
    for (const role of member.roles.cache.filter(r => r.id !== member.guild.id)
        .sort((a, b) => b.comparePositionTo(a)).values()) {
        if (roles.length + role.id.length + 5 > 1000) { roles += "…"; break; }
        roles += `<@&${role.id}> `;
    }
    return new EmbedBuilder().setColor(COLOR).setTitle(d.name).setThumbnail(d.avatar).addFields(
        { name: "Username", value: d.username, inline: true },
        { name: "ID", value: d.id, inline: true },
        { name: "Status", value: d.status, inline: true },
        { name: "Joined server", value: stamp(d.joinedAt) },
        { name: "Account created", value: stamp(d.createdAt) },
        { name: "Roles", value: roles || "None" }
    );
}

function setupCommands(client, { guildId, getStats }) {
    client.on(Events.InteractionCreate, async interaction => {
        if (!interaction.isChatInputCommand() || interaction.guildId !== guildId) return;
        const hidden = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });
        try {
            if (interaction.commandName === "stats") {
                const stats = getStats();
                if (!stats) return await hidden("Statistics are still loading.");
                await interaction.reply({ embeds: [statsEmbed(stats)] });
            } else if (interaction.commandName === "serverinfo") {
                await interaction.reply({ embeds: [serverEmbed(interaction.guild)] });
            } else if (interaction.commandName === "userinfo") {
                const user = interaction.options.getUser("user") || interaction.user;
                const member = interaction.guild.members.cache.get(user.id);
                if (!member) return await hidden("That user is not in this server.");
                await interaction.reply({ embeds: [userEmbed(member)], flags: MessageFlags.Ephemeral });
            }
        } catch (error) {
            console.error("[COMMAND ERROR]", error);
        }
    });
}

const registerCommands = guild => guild.commands.set(commands);

module.exports = { setupCommands, registerCommands, commands, statsEmbed, serverEmbed, userEmbed };
