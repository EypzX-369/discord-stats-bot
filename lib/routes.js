const crypto = require("node:crypto");
const { searchMembers, details } = require("./members");
const { allowedActions, TIMEOUT_MINUTES } = require("./access");

const isId = value => /^\d{17,20}$/.test(value);

function sameToken(a, b) {
    if (typeof a !== "string" || typeof b !== "string") return false;
    const x = Buffer.from(a), y = Buffer.from(b);
    return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/**
 * Member search and moderation routes. `requireAccess` must set
 * req.guild and req.member (the signed-in moderator).
 */
function registerRoutes(app, { requireAccess, allowedOrigin }) {
    const recent = new Map(); // moderator ID -> timestamps of recent actions

    function requireCsrf(req, res, next) {
        const origin = req.get("origin");
        if ((origin && origin !== allowedOrigin) ||
            !sameToken(req.get("x-csrf-token"), req.session.csrfToken)) {
            return res.status(403).json({ error: "Security check failed. Refresh the page and try again." });
        }
        next();
    }

    const fresh = (guild, id) => guild.members.fetch({ user: id, force: true }).catch(error => {
        if (error.code === 10007 || error.code === 10013) return null; // unknown member / user
        throw error;
    });

    app.get("/api/members", requireAccess, (req, res) => {
        res.json(searchMembers(req.guild, typeof req.query.q === "string" ? req.query.q : ""));
    });

    app.get("/api/members/:id", requireAccess, (req, res) => {
        const target = isId(req.params.id) && req.guild.members.cache.get(req.params.id);
        if (!target) return res.status(404).json({ error: "Member not found." });
        const actions = allowedActions(req.member, target);
        if (req.guild.mfaLevel === 1 && !req.session.user.mfa) {
            for (const key of Object.keys(actions)) actions[key] = false;
        }
        res.json({ member: details(target), actions });
    });

    app.post("/api/members/:id/moderate", requireAccess, requireCsrf, async (req, res) => {
        try {
            const { action, minutes } = req.body || {};
            const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";

            if (!isId(req.params.id) || !["timeout", "untimeout", "kick", "ban"].includes(action)) {
                return res.status(400).json({ error: "Invalid request." });
            }
            if (reason.length < 3 || reason.length > 300) {
                return res.status(400).json({ error: "Enter a reason of 3 to 300 characters." });
            }
            if (action === "timeout" && !TIMEOUT_MINUTES.includes(minutes)) {
                return res.status(400).json({ error: "Choose a valid timeout length." });
            }
            if (req.guild.mfaLevel === 1 && !req.session.user.mfa) {
                return res.status(403).json({ error: "This server requires 2FA for moderation. Enable it, then sign in again." });
            }

            const now = Date.now();
            const used = (recent.get(req.member.id) || []).filter(t => now - t < 60000);
            if (used.length >= 10) {
                return res.status(429).json({ error: "Too many actions. Wait a minute and try again." });
            }
            recent.set(req.member.id, [...used, now]);

            // Re-read both members from Discord so permissions are current.
            const actor = await fresh(req.guild, req.member.id);
            const target = await fresh(req.guild, req.params.id);
            if (!target) return res.status(404).json({ error: "That member is no longer in the server." });
            if (!actor || !allowedActions(actor, target)[action]) {
                return res.status(403).json({ error: "You or the bot cannot do this to that member (permissions or role order)." });
            }

            // This reason appears in Discord's own audit log.
            const auditReason = `${actor.user.username} (${actor.id}) via dashboard: ${reason}`.slice(0, 512);

            if (action === "timeout") await target.timeout(minutes * 60000, auditReason);
            else if (action === "untimeout") await target.timeout(null, auditReason);
            else if (action === "kick") await target.kick(auditReason);
            else await target.ban({ reason: auditReason });

            console.log(`[MODERATION] ${actor.id} ${action} ${target.id}`);
            res.json({ ok: true });
        } catch (error) {
            console.error("[MODERATION ERROR]", error);
            res.status(502).json({ error: "Discord rejected the action. Check the bot's permissions." });
        }
    });
}

module.exports = { registerRoutes };
