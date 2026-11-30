const { PermissionFlagsBits: P } = require("discord.js");

const TIMEOUT_MINUTES = [1, 5, 10, 60, 1440, 10080];

/** Discord user IDs from ALLOWED_USER_IDS (comma separated). */
function allowedUserIds() {
    return (process.env.ALLOWED_USER_IDS || "").split(",").map(id => id.trim()).filter(Boolean);
}

/**
 * The member must be listed in ALLOWED_USER_IDS and have Manage Server.
 * Administrator is included automatically by permissions.has().
 */
function canUseDashboard(member) {
    return Boolean(member) &&
        allowedUserIds().includes(member.id) &&
        member.permissions.has(P.ManageGuild);
}

/** Which moderation actions may `actor` perform on `target` through the bot? */
function allowedActions(actor, target) {
    const none = { timeout: false, untimeout: false, kick: false, ban: false };
    const { guild } = target;

    if (!canUseDashboard(actor)) return none;
    if (actor.id === target.id || target.id === guild.ownerId || target.id === guild.members.me.id) return none;

    const isOwner = actor.id === guild.ownerId;
    // A timed-out moderator cannot moderate inside Discord, so not here either.
    if (!isOwner && !actor.permissions.has(P.Administrator) && actor.isCommunicationDisabled()) return none;
    // Role hierarchy: the moderator must be strictly above the target.
    if (!isOwner && actor.roles.highest.comparePositionTo(target.roles.highest) <= 0) return none;

    // moderatable / kickable / bannable cover the BOT's permissions and role position.
    const timeout = actor.permissions.has(P.ModerateMembers) && target.moderatable;
    return {
        timeout,
        untimeout: timeout && target.isCommunicationDisabled(),
        kick: actor.permissions.has(P.KickMembers) && target.kickable,
        ban: actor.permissions.has(P.BanMembers) && target.bannable
    };
}

module.exports = { allowedUserIds, canUseDashboard, allowedActions, TIMEOUT_MINUTES };
