/* Live voice view, member search and moderation. All Discord text is set with textContent. */
const Panels = (() => {
  const byId = id => document.getElementById(id);
  let token = "", selected = null, pending = null, timer, searchRun = 0, profileRun = 0;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  const date = ms => (ms ? new Date(ms).toLocaleString() : "—");

  async function api(url, options) {
    const response = await fetch(url, options);
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) location.reload();
    if (!response.ok) throw new Error(data.error || "Request failed.");
    return data;
  }

  function person(member, onClick) {
    const row = el("button", "person");
    row.type = "button";
    const img = el("img");
    img.src = member.avatar; img.alt = ""; img.loading = "lazy";
    const text = el("span", "who");
    text.append(el("b", "", member.name + (member.bot ? " · BOT" : "")), el("small", "", "@" + member.username));
    row.append(img, text, el("i", "presence " + member.status));
    row.title = member.status;
    row.addEventListener("click", () => onClick(member.id));
    return row;
  }

  function openTab(name) {
    for (const button of document.querySelectorAll(".tabs button")) {
      button.classList.toggle("active", button.dataset.tab === name);
    }
    for (const tab of ["overview", "voice", "members"]) byId("tab-" + tab).hidden = tab !== name;
    if (name === "members") search();
  }

  function renderVoice(channels) {
    const root = byId("voiceLive");
    root.replaceChildren();
    if (!channels.length) return root.append(el("div", "empty", "No one is in a voice channel."));
    for (const channel of channels) {
      const card = el("article", "card list");
      const count = channel.limit ? `${channel.members.length}/${channel.limit}` : channel.members.length;
      card.append(el("h3", "section-title", `${channel.stage ? "Stage · " : ""}${channel.name} (${count})`));
      for (const m of channel.members) {
        const row = person(m, id => { openTab("members"); show(id); });
        const flags = [
          m.serverMute ? "Server muted" : m.selfMute && "Muted",
          m.serverDeaf ? "Server deafened" : m.selfDeaf && "Deafened",
          m.streaming && "Streaming", m.camera && "Camera", m.audience && "Audience"
        ].filter(Boolean);
        const badges = el("span", "badges");
        for (const flag of flags) badges.append(el("em", "", flag));
        row.querySelector(".who").append(badges);
        card.append(row);
      }
      root.append(card);
    }
  }

  async function search() {
    const run = ++searchRun;
    try {
      const data = await api("/api/members?q=" + encodeURIComponent(byId("search").value));
      if (run !== searchRun) return;
      byId("resultCount").textContent = byId("search").value.trim()
        ? `Showing ${data.members.length} of ${data.total} matches`
        : `Newest ${data.members.length} of ${data.total} members`;
      byId("results").replaceChildren(...data.members.map(m => person(m, show)));
      if (!data.members.length) byId("results").append(el("div", "empty", "No members found."));
    } catch (error) {
      byId("resultCount").textContent = error.message;
    }
  }

  async function show(id) {
    const run = ++profileRun;
    selected = id;
    const root = byId("profile");
    try {
      const { member: m, actions } = await api("/api/members/" + id);
      if (run !== profileRun) return;
      const head = person(m, show);
      const facts = el("dl");
      for (const [label, value] of [
        ["User ID", m.id], ["Status", m.status], ["Joined server", date(m.joinedAt)],
        ["Account created", date(m.createdAt)], ["Voice channel", m.voiceChannel || "—"],
        ["Boosting since", date(m.boostingSince)], ["Timed out until", date(m.timeoutUntil)]
      ]) facts.append(el("dt", "", label), el("dd", "", value));
      const roles = el("div", "roles");
      for (const role of m.roles) {
        const chip = el("span", "", role.name);
        if (role.color) chip.style.borderColor = role.color;
        roles.append(chip);
      }
      const buttons = el("div", "actions");
      for (const [action, label] of [["timeout", "Timeout"], ["untimeout", "Remove timeout"], ["kick", "Kick"], ["ban", "Ban"]]) {
        if (!actions[action]) continue;
        const button = el("button", "btn" + (action === "ban" || action === "kick" ? " danger" : ""), label);
        button.type = "button";
        button.addEventListener("click", () => ask(action, label, m));
        buttons.append(button);
      }
      if (!buttons.children.length) buttons.append(el("div", "empty", "No moderation actions available for this member."));
      root.replaceChildren(head, facts, el("h3", "section-title", "Roles"), roles, buttons);
      if (window.innerWidth <= 900) root.scrollIntoView({ behavior: "smooth" });
    } catch (error) {
      if (run === profileRun) root.replaceChildren(el("div", "empty", error.message));
    }
  }

  function ask(action, label, member) {
    pending = { action, id: member.id };
    byId("modTitle").textContent = `${label}: ${member.name} (@${member.username})`;
    byId("durationRow").hidden = action !== "timeout";
    byId("reason").value = "";
    byId("modError").textContent = "";
    byId("modConfirm").textContent = label;
    byId("modConfirm").disabled = false;
    byId("modDialog").showModal();
  }

  document.addEventListener("DOMContentLoaded", () => {
    for (const button of document.querySelectorAll(".tabs button")) {
      button.addEventListener("click", () => openTab(button.dataset.tab));
    }
    byId("search").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(search, 300); });
    byId("modCancel").addEventListener("click", () => byId("modDialog").close());
    byId("modForm").addEventListener("submit", async event => {
      event.preventDefault();
      byId("modConfirm").disabled = true;
      try {
        await api(`/api/members/${pending.id}/moderate`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
          body: JSON.stringify({
            action: pending.action, reason: byId("reason").value,
            minutes: Number(byId("duration").value)
          })
        });
        byId("modDialog").close();
        // Give the gateway a moment to update the member cache.
        setTimeout(() => { search(); if (selected) show(selected); }, 800);
      } catch (error) {
        byId("modError").textContent = error.message;
        byId("modConfirm").disabled = false;
      }
    });
  });

  return { setToken: value => { token = value; }, renderVoice };
})();
