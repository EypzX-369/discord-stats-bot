const test = require("node:test");
const assert = require("node:assert");
const { Collection, PermissionsBitField, PermissionFlagsBits: P } = require("discord.js");
const express = require("express");
const { allowedActions } = require("../lib/access");
const { searchMembers } = require("../lib/members");
const { registerRoutes } = require("../lib/routes");
const { commands } = require("../lib/commands");

const ID = n => String(100000000000000000n + BigInt(n));
function setup() {
    const guild = { id: ID(0), ownerId: ID(1), mfaLevel: 0, members: { cache: new Collection() } };
    const log = [];
    function add(n, rank, perms = [], extra = {}) {
        const m = {
            id: ID(n), guild, displayName: `User${n}`, joinedTimestamp: n,
            user: { username: `user${n}`, bot: false },
            permissions: new PermissionsBitField(perms),
            roles: { highest: { rank, comparePositionTo: o => rank - o.rank } },
            moderatable: true, kickable: true, bannable: true,
            isCommunicationDisabled: () => false,
            displayAvatarURL: () => "", voice: {},
            kick: async r => log.push(["kick", n, r]),
            ban: async () => log.push(["ban", n]),
            timeout: async ms => log.push(["timeout", n, ms]),
            ...extra
        };
        guild.members.cache.set(m.id, m);
        return m;
    }
    const all = [P.ManageGuild, P.ModerateMembers, P.KickMembers, P.BanMembers];
    const owner = add(1, 1, [P.Administrator]);
    const mod = add(2, 5, all);
    const peer = add(3, 5, all);
    const user = add(4, 1);
    const manager = add(5, 8, [P.ManageGuild]);
    guild.members.me = add(9, 9);
    guild.members.fetch = async ({ user: id }) => guild.members.cache.get(id);
    return { guild, owner, mod, peer, user, manager, log, add };
}

test("permission and role order rules", () => {
    const { owner, mod, peer, user, manager, guild, add } = setup();
    assert.equal(allowedActions(mod, user).ban, true);
    assert.equal(allowedActions(mod, peer).kick, false, "equal role");
    assert.equal(allowedActions(mod, owner).ban, false, "owner");
    assert.equal(allowedActions(mod, mod).kick, false, "self");
    assert.equal(allowedActions(mod, guild.members.me).kick, false, "bot");
    assert.equal(allowedActions(user, mod).kick, false, "no access");
    assert.deepEqual(Object.values(allowedActions(manager, user)), [false, false, false, false]);
    assert.equal(allowedActions(owner, peer).ban, true);
    assert.equal(allowedActions(mod, add(6, 1, [], { bannable: false })).ban, false, "bot cannot");
    mod.isCommunicationDisabled = () => true;
    assert.equal(allowedActions(mod, user).kick, false, "timed-out moderator");
});

test("member search", () => {
    const { guild } = setup();
    assert.equal(searchMembers(guild, "USER4").total, 1);
    assert.equal(searchMembers(guild, ID(3)).members[0].username, "user3");
    assert.equal(searchMembers(guild, "").members[0].id, ID(9));
});

test("moderation route checks", async t => {
    const { guild, mod, user, peer, log } = setup();
    const session = { csrfToken: "secret", user: { mfa: false } };
    let actor = mod;
    const app = express();
    app.use(express.json(), (req, _res, next) => { req.session = session; next(); });
    registerRoutes(app, {
        allowedOrigin: "http://good.test",
        requireAccess: (req, _res, next) => { req.guild = guild; req.member = actor; next(); }
    });
    const server = app.listen(0);
    t.after(() => server.close());
    const send = async (target, body, headers = {}) => (await fetch(
        `http://127.0.0.1:${server.address().port}/api/members/${target.id}/moderate`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-CSRF-Token": "secret", ...headers },
            body: JSON.stringify(body)
        })).status;
    const kick = { action: "kick", reason: "spamming" };

    assert.equal(await send(user, kick, { "X-CSRF-Token": "wrong" }), 403);
    assert.equal(await send(user, kick, { Origin: "http://evil.test" }), 403);
    assert.equal(await send(user, { action: "kick", reason: "" }), 400);
    assert.equal(await send(user, { action: "timeout", reason: "spam", minutes: 99999 }), 400);
    assert.equal(await send(peer, kick), 403);
    guild.mfaLevel = 1;
    assert.equal(await send(user, kick), 403);
    guild.mfaLevel = 0;
    assert.equal(log.length, 0, "nothing ran for rejected requests");
    assert.equal(await send(user, { action: "timeout", reason: "spam", minutes: 10 }), 200);
    assert.equal(await send(user, kick), 200);
    assert.deepEqual(log[0], ["timeout", 4, 600000]);
    assert.match(log[1][2], /user2 .*via dashboard: spamming/);
    let status;
    for (let i = 0; i < 12; i++) status = await send(user, kick);
    assert.equal(status, 429);
});

test("slash command definitions", () => {
    assert.deepEqual(commands.map(c => c.name), ["stats", "serverinfo", "userinfo"]);
});
