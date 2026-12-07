const VIEWS = ["products", "orders", "track", "account", "settings", "contact"];
const KINDS = {
  rfq: "RFQ",
  sample: "Sample",
  audit: "Audit",
  sourcing: "Sourcing",
  complaint: "Complaint",
  forecast: "Forecast"
};
const STATUSES = [
  "Submitted",
  "Under review",
  "Quoted",
  "Negotiating",
  "Awaiting approval",
  "Accepted",
  "PO issued",
  "Tech transfer",
  "Exhibit batch",
  "Commercial batch",
  "QC release",
  "Approved",
  "Scheduled",
  "Searching",
  "Match found",
  "Investigating",
  "CAPA in progress",
  "Confirmed",
  "Partially confirmed",
  "Dispatched",
  "Delivered",
  "Completed",
  "Declined",
  "Closed",
  "Rejected",
  "No match"
];
const PRODUCTION = ["Tech transfer", "Exhibit batch", "Commercial batch", "QC release"];
const STEPS = {
  rfq: ["Submitted", "Quoted", "Accepted", "PO issued", "In production", "Dispatched", "Delivered"],
  sample: ["Submitted", "Approved", "Dispatched", "Delivered"],
  audit: ["Submitted", "Scheduled", "Completed"],
  sourcing: ["Submitted", "Searching", "Match found"],
  complaint: ["Submitted", "Investigating", "CAPA in progress", "Closed"],
  forecast: ["Submitted", "Confirmed"]
};
const STOPPED = ["Rejected", "Closed", "Declined", "No match"];
const OPEN_FOR_BUYER = ["Quoted", "Awaiting approval"];
const DONE = [
  "Delivered",
  "Completed",
  "Match found",
  "Confirmed",
  "Partially confirmed",
  ...STOPPED
];
const isStopped = (o) =>
  STOPPED.includes(o.status) && !(o.kind === "complaint" && o.status === "Closed");

const $ = (id) => document.getElementById(id);
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );
const fmtDate = (iso) =>
  iso
    ? new Date(iso.length === 10 ? iso + "T12:00:00" : iso).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric"
      })
    : "—";
const fmtTime = (iso) =>
  iso
    ? new Date(iso).toLocaleString(undefined, {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit"
      })
    : "";
const slug = (st) => String(st).toLowerCase().replace(/\s+/g, "-");
const badge = (st) => `<span class="status st-${slug(st)}">${esc(st)}</span>`;
const product = (node) => FORMULATIONS.find((f) => f.node === node);
const say = (el, text, ok) => {
  el.style.color = ok === undefined ? "#5f7586" : ok ? "#1c7c82" : "#b3261e";
  el.textContent = text;
};
const money = (v, cur) =>
  (cur === "INR" ? "₹" : cur === "EUR" ? "€" : "$") +
  Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 });
const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "");
const kindOf = (o) => o.kind || "rfq";

let ordersCache = null;
async function loadOrders(force) {
  if (!ordersCache || force) ordersCache = await Auth.orders();
  return ordersCache;
}
function handleAuthError() {
  if (!Auth.session()) {
    location.href = "login.html";
    return true;
  }
  return false;
}

async function route() {
  const [name, arg] = location.hash.slice(1).split("/");
  const view = VIEWS.includes(name) ? name : "products";
  if (view !== "products" && !Auth.session()) {
    location.href = "login.html";
    return;
  }
  document.querySelectorAll(".view").forEach((v) => (v.hidden = v.dataset.view !== view));
  document
    .querySelectorAll("#menu a[data-nav]")
    .forEach((a) => a.classList.toggle("active", a.dataset.nav === view));
  window.scrollTo(0, 0);
  try {
    if (view === "orders") await showOrders();
    if (view === "track") await showTrack(arg ? decodeURIComponent(arg) : "");
    if (view === "account") await showAccount();
    if (view === "settings") await showSettings();
    if (view === "contact") await showContact();
  } catch (err) {
    if (!handleAuthError(err)) alert(err.message);
  }
}
window.addEventListener("hashchange", route);

const seenKey = () => "seen:" + (Auth.session() ? Auth.session().user.email : "");
const seenMap = () => JSON.parse(localStorage.getItem(seenKey()) || "{}");
const sig = (o) =>
  o.history.length +
  (o.thread || []).filter((t) => t.from === "admin").length +
  (o.artwork || []).filter((a) => a.type === "proof").length +
  ((o.po && o.po.milestones) || []).filter((m) => m.status !== "pending").length;
const isNew = (o) => (seenMap()[o.id] || 1) < sig(o);
function markSeen(o) {
  const m = seenMap();
  m[o.id] = sig(o);
  localStorage.setItem(seenKey(), JSON.stringify(m));
}
function updateBell(orders) {
  const n = orders.filter(isNew).length,
    bell = $("bell");
  bell.hidden = !Auth.session() || n === 0;
  $("bellCount").textContent = n;
  bell.title = n + " update" + (n === 1 ? "" : "s");
}

const fStatus = $("fStatus"),
  fKind = $("fKind");
STATUSES.forEach((s) => fStatus.add(new Option(s, s)));
[fStatus, fKind].forEach((el) => el.addEventListener("change", () => showOrders()));

function productCell(o) {
  if (kindOf(o) === "sourcing") {
    const d = o.details || {};
    return `${esc(d.molecule || "—")}<small>${esc(
      [d.strength, d.form].filter(Boolean).join(" ·" + " ") || "Sourcing request"
    )}</small>`;
  }
  const p = product(o.node);
  return `${esc(o.node)}<small>${esc(p ? p.molecule + " · " + p.form : "")}</small>`;
}
async function showOrders() {
  const all = await loadOrders(true);
  updateBell(all);
  const list = all.filter(
    (o) =>
      (!fStatus.value || o.status === fStatus.value) && (!fKind.value || kindOf(o) === fKind.value)
  );
  $("ordersBody").innerHTML = list
    .map(
      (o) => `<tr>
      <td><b>${esc(o.id)}</b>${isNew(o) ? ' <span class="dot-new">New</span>' : ""}</td>
      <td><span class="kind kind-${kindOf(o)}">${KINDS[kindOf(o)]}</span></td>
      <td>${productCell(o)}</td>
      <td>${
        o.qty
          ? esc(Number(o.qty).toLocaleString()) +
            (o.belowMoq
              ? ' <span class="flag"' + ' title="Below MOQ – exception requested">↓MOQ</span>'
              : "")
          : "—"
      }</td>
      <td>${fmtDate(o.created)}</td>
      <td>${badge(o.status)}</td>
      <td><a href="#track/${encodeURIComponent(o.id)}">Track →</a>
        ${
          kindOf(o) === "rfq"
            ? `<button class="link-btn again" data-node="${esc(o.node)}"` +
              ` data-qty="${esc(o.qty)}">Request again</button>`
            : ""
        }</td></tr>`
    )
    .join("");
  $("noOrders").hidden = list.length > 0;
  $("noOrders").innerHTML = all.length
    ? "No requests match these filters."
    : 'No requests yet. <a href="#products">Browse products</a> and request a quote or a sample.';
  document.querySelector(".table-wrap").hidden = list.length === 0;
}
$("ordersBody").addEventListener("click", (e) => {
  const b = e.target.closest(".again");
  if (!b) return;
  openRFQ([{ node: b.dataset.node, qty: Number(b.dataset.qty) }]);
});
