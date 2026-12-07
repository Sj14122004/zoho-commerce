async function showAccount() {
  const [a, orders, team] = await Promise.all([Auth.account(), loadOrders(true), Auth.team()]);
  const role = (team.me && team.me.role) || a.role || "owner";
  $("profile").innerHTML = `
    <dt>Name</dt><dd>${esc(a.name)}</dd>
    <dt>Email</dt><dd>${esc(a.email)}</dd>
    <dt>Company</dt><dd>${esc(a.company || team.company.name || "—")}</dd>
    <dt>Role</dt><dd><span class="role role-${esc(role)}">${esc(role)}</span></dd>
    <dt>Account</dt><dd>${
      a.status === "approved"
        ? '<span class="status st-accepted">Approved' + "</span>"
        : badge(a.status)
    }</dd>
    <dt>Member since</dt><dd>${fmtDate(a.createdAt)}</dd>`;
  renderDashboard(orders);
  renderTeam(team, role);
}

function renderDashboard(orders) {
  const open = orders.filter((o) => !DONE.includes(o.status)).length;
  const waiting = orders.filter(
    (o) => OPEN_FOR_BUYER.includes(o.status) && !Auth.quoteExpired(o)
  ).length;
  const pos = orders.filter((o) => o.po).length;
  $("kpis").innerHTML = [
    ["Total requests", orders.length],
    ["Open", open],
    ["Waiting for you", waiting],
    ["Purchase orders", pos]
  ]
    .map(([l, v]) => `<div class="kpi"><strong>${v}</strong><span>${l}</span></div>`)
    .join("");

  const byStatus = {};
  orders.forEach((o) => (byStatus[o.status] = (byStatus[o.status] || 0) + 1));
  const rows = Object.entries(byStatus).sort((x, y) => y[1] - x[1]);
  const max = Math.max(1, ...rows.map((r) => r[1]));
  $("chartStatus").innerHTML = rows.length
    ? rows
        .map(
          ([s, n]) =>
            `<div class="meter"><span class="m-label">${esc(s)}</span><span class="m-track">` +
            `<span class="m-fill" style="width:${((n / max) * 100).toFixed(1)}%"></span></span>` +
            `<span class="m-val">${n}</span></div>`
        )
        .join("")
    : '<p class="sub">No requests yet.</p>';

  const months = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({
      key: d.getFullYear() + "-" + d.getMonth(),
      label: d.toLocaleDateString(undefined, { month: "short" }),
      long: d.toLocaleDateString(undefined, { month: "long", year: "numeric" }),
      n: 0
    });
  }
  orders.forEach((o) => {
    const d = new Date(o.created),
      m = months.find((x) => x.key === d.getFullYear() + "-" + d.getMonth());
    if (m) m.n++;
  });
  const mMax = Math.max(1, ...months.map((m) => m.n));
  $("chartMonths").innerHTML = months
    .map(
      (m) =>
        `<div class="col" tabindex="0" data-tip="${esc(m.long)}:` +
        ` ${m.n} request${m.n === 1 ? "" : "s"}">
      <span class="c-val">${m.n || ""}</span><span class="c-bar"` +
        ` style="height:${m.n ? Math.max(4, (m.n / mMax) * 100) : 0}%"></span><span` +
        ` class="c-label">${esc(m.label)}</span></div>`
    )
    .join("");

  $("dashTable").innerHTML =
    `<table class="mini-table"><thead><tr><th>Status</th><th>Requests</th></tr></thead>` +
    `<tbody>${
      rows.map(([s, n]) => `<tr><td>${esc(s)}</td><td>${n}</td>` + `</tr>`).join("") ||
      '<tr><td colspan="2">—</td></tr>'
    }</tbody></table>
    <table class="mini-table"><thead><tr><th>Month</th><th>Requests</th></tr></thead>` +
    `<tbody>${months
      .map((m) => `<tr><td>${esc(m.long)}</td><td>${m.n}</td>` + `</tr>`)
      .join("")}</tbody></table>`;
}
const tip = $("chartTip"),
  chartMonths = $("chartMonths");
const showTip = (col) => {
  tip.textContent = col.dataset.tip;
  tip.hidden = false;
  const box = chartMonths.getBoundingClientRect(),
    r = col.getBoundingClientRect();
  tip.style.left = r.left - box.left + r.width / 2 + "px";
};
chartMonths.addEventListener("mouseover", (e) => {
  const c = e.target.closest(".col");
  if (c) showTip(c);
});
chartMonths.addEventListener("focusin", (e) => {
  const c = e.target.closest(".col");
  if (c) showTip(c);
});
chartMonths.addEventListener("mouseleave", () => (tip.hidden = true));
chartMonths.addEventListener("focusout", () => (tip.hidden = true));

function renderTeam(team, role) {
  $("teamName").textContent = team.company.name || "Your company";
  $("teamList").innerHTML =
    team.members
      .map(
        (m) =>
          `<li><div><b>${esc(m.name)}</b><small>${esc(m.email)}</small></div><span class="role` +
          ` role-${esc(m.role)}">${esc(m.role)}</span></li>`
      )
      .join("") +
    (team.invites || [])
      .map(
        (i) =>
          `<li class="pending"><div><b>${esc(i.email)}</b><small>Invitation pending</small>` +
          `</div><span class="role role-${esc(i.role)}">${esc(i.role)}</span></li>`
      )
      .join("");
  const owner = role === "owner";
  $("inviteForm").hidden = !owner;
  $("limitForm").elements.limit.value = team.company.limit || 0;
  [...$("limitForm").elements].forEach((el) => (el.disabled = !owner));
  $("teamAdmin").querySelector(".owner-note")?.remove();
  if (!owner)
    $("teamAdmin").insertAdjacentHTML(
      "afterbegin",
      `<p class="sub owner-note">Only the account owner can invite colleagues or change the` +
        ` approval limit${
          team.company.limit
            ? ` (currently` + ` ${Number(team.company.limit).toLocaleString()})`
            : ""
        }.</p>`
    );
}
$("inviteForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target,
    m = f.querySelector(".form-msg");
  say(m, "Sending…");
  try {
    const r = await Auth.invite(f.elements.email.value.trim().toLowerCase(), f.elements.role.value);
    say(m, r.message, true);
    f.reset();
    renderTeam(await Auth.team(), "owner");
  } catch (err) {
    if (!handleAuthError(err)) say(m, err.message, false);
  }
});
$("limitForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target,
    m = f.querySelector(".form-msg");
  try {
    const r = await Auth.setLimit(Number(f.elements.limit.value));
    say(m, r.message, true);
  } catch (err) {
    if (!handleAuthError(err)) say(m, err.message, false);
  }
});

const profileForm = $("profileForm"),
  passwordForm = $("passwordForm");
async function showSettings() {
  const a = await Auth.account();
  profileForm.elements.name.value = a.name;
  profileForm.elements.company.value = a.company || "";
  profileForm.elements.email.value = a.email;
  profileForm.querySelector(".form-msg").textContent = "";
  passwordForm.reset();
  passwordForm.querySelector(".form-msg").textContent = "";
  $("demoRoleCard").hidden = !DEMO;
  if (DEMO) $("demoRole").value = Auth.demoRole();
}
$("demoRole").addEventListener("change", (e) => {
  Auth.demoRole(e.target.value);
  e.target.closest(".card").querySelector(".sub").textContent =
    `You are now acting as: ${e.target.value}. Open a quote to see what this role can do.`;
});
profileForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const m = profileForm.querySelector(".form-msg");
  say(m, "Saving…");
  try {
    const res = await Auth.updateAccount(
      profileForm.elements.name.value.trim(),
      profileForm.elements.company.value.trim()
    );
    say(m, res.message, true);
    renderAuth();
  } catch (err) {
    if (!handleAuthError(err)) say(m, err.message, false);
  }
});
passwordForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const m = passwordForm.querySelector(".form-msg"),
    f = passwordForm;
  if (f.elements.password.value !== f.elements.confirm.value)
    return say(m, "New passwords do not match.", false);
  say(m, "Updating…");
  try {
    const res = await Auth.changePassword(f.elements.current.value, f.elements.password.value);
    say(m, res.message, true);
    f.reset();
  } catch (err) {
    if (!handleAuthError(err)) say(m, err.message, false);
  }
});

const contactForm = $("contactForm");
async function showContact() {
  const sel = contactForm.elements.rfq_id,
    keep = sel.value;
  sel.length = 1;
  (await loadOrders()).forEach((o) =>
    sel.add(
      new Option(
        `${o.id} – ${o.node || (o.details || {}).molecule || KINDS[kindOf(o)]} (${o.status})`,
        o.id
      )
    )
  );
  sel.value = keep;
}
contactForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const m = contactForm.querySelector(".form-msg"),
    f = contactForm;
  say(m, "Sending…");
  try {
    const res = await Auth.contactAdmin(
      f.elements.subject.value.trim(),
      f.elements.message.value.trim(),
      f.elements.rfq_id.value
    );
    say(m, res.message, true);
    f.reset();
  } catch (err) {
    if (!handleAuthError(err)) say(m, err.message, false);
  }
});

route();
if (Auth.session())
  loadOrders()
    .then(updateBell)
    .catch(() => {});
