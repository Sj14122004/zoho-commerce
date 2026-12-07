/* Buyer portal views: Orders, Track, Account (dashboard + team), Settings, Contact admin. Switched by the URL hash. */
(function () {
  const VIEWS = ["products", "orders", "track", "account", "settings", "contact"];
  const KINDS = { rfq: "RFQ", sample: "Sample", audit: "Audit", sourcing: "Sourcing", complaint: "Complaint", forecast: "Forecast" };
  const STATUSES = ["Submitted", "Under review", "Quoted", "Negotiating", "Awaiting approval", "Accepted", "PO issued",
    "Tech transfer", "Exhibit batch", "Commercial batch", "QC release", "Approved", "Scheduled", "Searching", "Match found",
    "Investigating", "CAPA in progress", "Confirmed", "Partially confirmed",
    "Dispatched", "Delivered", "Completed", "Declined", "Closed", "Rejected", "No match"];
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
  const OPEN_FOR_BUYER = ["Quoted", "Awaiting approval"];          // statuses where the buyer has to act
  const DONE = ["Delivered", "Completed", "Match found", "Confirmed", "Partially confirmed", ...STOPPED];
  const isStopped = o => STOPPED.includes(o.status) && !(o.kind === "complaint" && o.status === "Closed");

  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtDate = iso => iso ? new Date(iso.length === 10 ? iso + "T12:00:00" : iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—";
  const fmtTime = iso => iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
  const slug = st => String(st).toLowerCase().replace(/\s+/g, "-");
  const badge = st => `<span class="status st-${slug(st)}">${esc(st)}</span>`;
  const product = node => FORMULATIONS.find(f => f.node === node);
  const say = (el, text, ok) => { el.style.color = ok === undefined ? "#5f7586" : ok ? "#1c7c82" : "#b3261e"; el.textContent = text; };
  const money = (v, cur) => (cur === "INR" ? "₹" : cur === "EUR" ? "€" : "$") + Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 });
  const safeUrl = u => /^https?:\/\//i.test(u || "") ? u : "";
  const kindOf = o => o.kind || "rfq";

  let ordersCache = null;
  async function loadOrders(force) {
    if (!ordersCache || force) ordersCache = await Auth.orders();
    return ordersCache;
  }
  function handleAuthError() {
    if (!Auth.session()) { location.href = "login.html"; return true; }
    return false;
  }

  /* ----- Router ----- */
  async function route() {
    const [name, arg] = location.hash.slice(1).split("/");
    const view = VIEWS.includes(name) ? name : "products";
    if (view !== "products" && !Auth.session()) { location.href = "login.html"; return; }
    document.querySelectorAll(".view").forEach(v => (v.hidden = v.dataset.view !== view));
    document.querySelectorAll("#menu a[data-nav]").forEach(a => a.classList.toggle("active", a.dataset.nav === view));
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

  /* ----- Notifications: requests updated since the buyer last looked ----- */
  const seenKey = () => "seen:" + (Auth.session() ? Auth.session().user.email : "");
  const seenMap = () => JSON.parse(localStorage.getItem(seenKey()) || "{}");
  // A request is "new" when anything changed since the buyer last opened it: status, a reply, a proof or an invoice
  const sig = o => o.history.length + (o.thread || []).filter(t => t.from === "admin").length +
    (o.artwork || []).filter(a => a.type === "proof").length + ((o.po && o.po.milestones) || []).filter(m => m.status !== "pending").length;
  const isNew = o => (seenMap()[o.id] || 1) < sig(o);
  function markSeen(o) { const m = seenMap(); m[o.id] = sig(o); localStorage.setItem(seenKey(), JSON.stringify(m)); }
  function updateBell(orders) {
    const n = orders.filter(isNew).length, bell = $("bell");
    bell.hidden = !Auth.session() || n === 0;
    $("bellCount").textContent = n;
    bell.title = n + " update" + (n === 1 ? "" : "s");
  }

  /* ----- Order history ----- */
  const fStatus = $("fStatus"), fKind = $("fKind");
  STATUSES.forEach(s => fStatus.add(new Option(s, s)));
  [fStatus, fKind].forEach(el => el.addEventListener("change", () => showOrders()));

  function productCell(o) {
    if (kindOf(o) === "sourcing") {
      const d = o.details || {};
      return `${esc(d.molecule || "—")}<small>${esc([d.strength, d.form].filter(Boolean).join(" · ") || "Sourcing request")}</small>`;
    }
    const p = product(o.node);
    return `${esc(o.node)}<small>${esc(p ? p.molecule + " · " + p.form : "")}</small>`;
  }
  async function showOrders() {
    const all = await loadOrders(true);
    updateBell(all);
    const list = all.filter(o => (!fStatus.value || o.status === fStatus.value) && (!fKind.value || kindOf(o) === fKind.value));
    $("ordersBody").innerHTML = list.map(o => `<tr>
        <td><b>${esc(o.id)}</b>${isNew(o) ? ' <span class="dot-new">New</span>' : ""}</td>
        <td><span class="kind kind-${kindOf(o)}">${KINDS[kindOf(o)]}</span></td>
        <td>${productCell(o)}</td>
        <td>${o.qty ? esc(Number(o.qty).toLocaleString()) + (o.belowMoq ? ' <span class="flag" title="Below MOQ – exception requested">↓MOQ</span>' : "") : "—"}</td>
        <td>${fmtDate(o.created)}</td>
        <td>${badge(o.status)}</td>
        <td><a href="#track/${encodeURIComponent(o.id)}">Track →</a>
          ${kindOf(o) === "rfq" ? `<button class="link-btn again" data-node="${esc(o.node)}" data-qty="${esc(o.qty)}">Request again</button>` : ""}</td></tr>`).join("");
    $("noOrders").hidden = list.length > 0;
    $("noOrders").innerHTML = all.length
      ? "No requests match these filters."
      : 'No requests yet. <a href="#products">Browse products</a> and request a quote or a sample.';
    document.querySelector(".table-wrap").hidden = list.length === 0;
  }
  $("ordersBody").addEventListener("click", e => {
    const b = e.target.closest(".again"); if (!b) return;
    openRFQ([{ node: b.dataset.node, qty: Number(b.dataset.qty) }]);   // re-order with the same quantity
  });

  /* ----- Track ----- */
  $("trackForm").addEventListener("submit", e => {
    e.preventDefault();
    location.hash = "track/" + encodeURIComponent($("trackId").value.trim().toUpperCase());
  });

  function stepIndex(o) {
    const k = kindOf(o), st = o.status;
    if (k === "forecast" && st === "Partially confirmed") return 1;
    if (k !== "rfq") return STEPS[k].indexOf(st);
    if (st === "Submitted" || st === "Under review") return 0;
    if (["Quoted", "Negotiating", "Awaiting approval"].includes(st)) return 1;
    if (PRODUCTION.includes(st)) return 4;
    return STEPS.rfq.indexOf(st);
  }

  function quoteHTML(o, role) {
    const q = o.quote; if (!q) return "";
    const goods = q.price * o.qty, expired = Auth.quoteExpired(o);
    const old = (o.quotes || []).slice().reverse();
    let action = "";
    if (o.status === "Quoted" && expired) {
      action = `<p class="warn-note">⏰ This quote expired on ${fmtDate(q.validUntil)}. <a href="#contact">Ask the admin for a revised quote</a>.</p>`;
    } else if (o.status === "Quoted") {
      action = `<div class="decide no-print">
        <label class="check nda"><input type="checkbox" id="ndaTick"> I agree to the JollyRx <a href="#" id="ndaLink">Non-Disclosure Agreement</a>: plant details shared after acceptance stay confidential.</label>
        <div class="decide-btns">
          <button class="btn btn-primary" id="acceptBtn">Accept quote</button>
          <button class="btn btn-ghost" id="counterBtn">Negotiate</button>
          <button class="btn btn-ghost" id="declineBtn">Decline</button>
        </div>
        <form class="counter-form" id="counterForm" hidden>
          <div class="two">
            <label>Target unit price (${esc(q.currency)})<input type="number" name="target_price" min="0" step="0.0001" required></label>
            <label>Wanted lead time<input name="lead_time" maxlength="60" placeholder="e.g. 4 weeks"></label>
          </div>
          <label>Message<textarea name="message" rows="2" maxlength="300" placeholder="Volume commitment, payment terms…"></textarea></label>
          <button class="btn btn-primary" style="margin-top:10px">Send counter-offer</button>
        </form>
        <div class="form-msg" id="decideMsg"></div>
      </div>`;
    } else if (o.status === "Negotiating") {
      const c = (o.counters || []).at(-1) || {};
      action = `<p class="info-note">↔ Your counter-offer (${money(c.price || 0, q.currency)}/unit${c.leadTime ? ", " + esc(c.leadTime) : ""}) is with the plant. A revised quote will appear here.</p>`;
    } else if (o.status === "Awaiting approval") {
      const a = o.approval || {};
      action = role === "buyer"
        ? `<p class="info-note">⏳ Waiting for your company's approver – value ${money((a.value || goods).toFixed(2), q.currency)} is above your limit.</p>`
        : `<div class="decide no-print"><p class="info-note">${esc(a.requestedBy || "A buyer")} wants to accept this quote (${money((a.value || goods).toFixed(2), q.currency)}). It is above your company's approval limit.</p>
            <div class="decide-btns"><button class="btn btn-primary" id="approveBtn">Approve</button><button class="btn btn-ghost" id="rejectApprBtn">Reject</button></div>
            <div class="form-msg" id="decideMsg"></div></div>`;
    }
    return `<div class="quote-box">
      <h4>Quote${q.version > 1 ? ` <span class="ver">v${q.version}</span>` : ""}${expired ? ' <span class="status st-rejected">Expired</span>' : ""}</h4>
      <div class="quote-grid">
        <div><span>Unit price</span><b>${money(q.price, q.currency)}</b></div>
        <div><span>Goods value</span><b>${money(goods.toFixed(2), q.currency)}</b></div>
        <div><span>Incoterm</span><b>${esc(q.incoterm || "—")}</b></div>
        <div><span>Lead time</span><b>${esc(q.leadTime || "—")}</b></div>
        <div><span>Valid until</span><b>${fmtDate(q.validUntil)}</b></div>
      </div>
      ${old.length ? `<details class="versions"><summary>Earlier versions (${old.length})</summary><ul>${old.map(v =>
        `<li>v${esc(v.version || "1")}: ${money(v.price, v.currency)}/unit · ${esc(v.leadTime || "")} · valid to ${fmtDate(v.validUntil)}</li>`).join("")}</ul></details>` : ""}
      ${(o.counters || []).length ? `<details class="versions"><summary>Your counter-offers (${o.counters.length})</summary><ul>${o.counters.map(c =>
        `<li>${money(c.price, q.currency)}/unit${c.leadTime ? " · " + esc(c.leadTime) : ""}${c.message ? " – “" + esc(c.message) + "”" : ""} <time>${fmtTime(c.at)}</time></li>`).join("")}</ul></details>` : ""}
      <details class="landed no-print"${o.status === "Quoted" ? " open" : ""}>
        <summary>Landed-cost calculator</summary>
        <div class="landed-grid">
          <label>Freight (${esc(q.currency)})<input type="number" min="0" step="0.01" id="lcFreight" value="0"></label>
          <label>Insurance %<input type="number" min="0" step="0.1" id="lcIns" value="0.5"></label>
          <label>Import duty %<input type="number" min="0" step="0.1" id="lcDuty" value="10"></label>
          <label>Other charges (${esc(q.currency)})<input type="number" min="0" step="0.01" id="lcOther" value="0"></label>
        </div>
        <p class="landed-out" id="lcOut" data-goods="${goods}" data-qty="${o.qty}" data-cur="${esc(q.currency)}"></p>
      </details>
      ${action}
    </div>`;
  }

  function poHTML(o) {
    if (o.po) {
      const p = o.po;
      return `<div class="sub-card"><h4>Purchase order</h4>
        <dl class="rfq-meta"><dt>PO number</dt><dd>${esc(p.number)}</dd><dt>Value</dt><dd>${money(Number(p.value || 0).toFixed(2), p.currency)}</dd>
        <dt>Payment terms</dt><dd>${esc(p.terms)}</dd><dt>Deliver to</dt><dd>${esc(p.address)}</dd>
        ${p.billing ? `<dt>Bill to</dt><dd>${esc(p.billing)}</dd>` : ""}<dt>Raised</dt><dd>${fmtTime(p.at)}${p.by ? " by " + esc(p.by) : ""}</dd></dl></div>`;
    }
    if (o.status !== "Accepted") return "";
    return `<form class="sub-card no-print" id="poForm"><h4>Create purchase order</h4>
      <p class="sub">Turn the accepted quote into a PO – ${money((o.quote.price * o.qty).toFixed(2), o.quote.currency)} for ${Number(o.qty).toLocaleString()} units.</p>
      <div class="two">
        <label>Your PO number<input name="number" required maxlength="40" placeholder="e.g. PO-2026-0142"></label>
        <label>Payment terms<select name="terms" required><option value="">Choose…</option>
          <option>Advance payment</option><option>LC at sight</option><option>Net 30</option><option>Net 60</option></select></label>
      </div>
      <label>Payment schedule<select name="plan">
        <option value="standard">As per payment terms</option>
        <option value="30-40-30">Milestones: 30% advance · 40% after QC release · 30% on delivery</option></select></label>
      <label>Delivery address<textarea name="address" rows="2" required minlength="10" maxlength="300"></textarea></label>
      <label>Billing address (if different)<textarea name="billing" rows="2" maxlength="300"></textarea></label>
      <button class="btn btn-primary" style="margin-top:12px">Send purchase order</button>
      <div class="form-msg" id="poMsg"></div></form>`;
  }

  function productionHTML(o) {
    const b = o.batches || [];
    if (!b.length && !PRODUCTION.includes(o.status)) return "";
    return `<div class="sub-card"><h4>Production</h4>
      <div class="steps mini">${PRODUCTION.map((s, i) => {
        const at = PRODUCTION.indexOf(o.status), passed = ["Dispatched", "Delivered"].includes(o.status);
        return `<div class="${passed || i <= at ? "done" : ""}">${s}</div>`; }).join("")}</div>
      ${b.length ? `<table class="mini-table"><thead><tr><th>Batch</th><th>Stage</th><th>Quantity</th><th>CoA</th></tr></thead><tbody>${b.map(x =>
        `<tr><td>${esc(x.no)}</td><td>${esc(x.stage)}</td><td>${Number(x.qty || 0).toLocaleString()}</td>
         <td>${safeUrl(x.coa) ? `<a href="${esc(x.coa)}" target="_blank" rel="noopener">Download</a>` : x.coa ? "Sample CoA (demo)" : "Pending"}</td></tr>`).join("")}</tbody></table>`
        : '<p class="sub">Batch records and Certificates of Analysis will appear here.</p>'}</div>`;
  }

  function vaultHTML(o) {
    const docs = o.vault || [];
    if (!docs.length) return o.ndaAcceptedAt ? '<div class="sub-card"><h4>Document vault</h4><p class="sub">NDA signed – the admin will release plant documents here.</p></div>' : "";
    const now = Date.now();
    return `<div class="sub-card"><h4>🔒 Document vault <span class="sub" style="font-weight:400">· shared under NDA</span></h4>
      <ul class="vault">${docs.map(d => {
        const exp = d.expiry ? new Date(d.expiry + "T23:59:59").getTime() : 0;
        const state = !exp ? "" : exp < now ? '<span class="status st-rejected">Expired</span>'
          : exp - now < 60 * 864e5 ? '<span class="status st-negotiating">Expires soon</span>' : '<span class="status st-accepted">Valid</span>';
        return `<li><span class="doc-ic">📄</span><div><b>${esc(d.name)}</b>${d.expiry ? `<small>Valid until ${fmtDate(d.expiry)}</small>` : ""}</div>
          ${state}${safeUrl(d.url) ? `<a class="btn btn-ghost" href="${esc(d.url)}" target="_blank" rel="noopener">Open</a>` : '<span class="sub">demo file</span>'}</li>`;
      }).join("")}</ul></div>`;
  }

  function paymentsHTML(o) {
    const ms = (o.po && o.po.milestones) || [];
    if (!ms.length) return "";
    const paid = ms.filter(m => m.status === "paid").reduce((a, m) => a + m.amount, 0);
    const state = m => m.status === "paid" ? '<span class="status st-accepted">Paid</span>'
      : m.status === "invoiced" ? '<span class="status st-negotiating">Invoiced – please pay</span>'
      : Auth.milestoneDue(o, m) ? '<span class="status st-under-review">Due now</span>' : '<span class="status st-submitted">Upcoming</span>';
    return `<div class="sub-card"><h4>Payment schedule <span class="sub" style="font-weight:400">· ${money(paid.toFixed(2), o.po.currency)} of ${money(Number(o.po.value).toFixed(2), o.po.currency)} paid</span></h4>
      <div class="pay-bar"><span style="width:${(paid / (o.po.value || 1) * 100).toFixed(1)}%"></span></div>
      <table class="mini-table"><thead><tr><th>Milestone</th><th>Share</th><th>Amount</th><th>Falls due at</th><th>Status</th><th></th></tr></thead><tbody>${ms.map(m =>
        `<tr><td>${esc(m.label)}</td><td>${m.pct}%</td><td>${money(m.amount.toFixed(2), o.po.currency)}</td><td>${esc(m.trigger)}</td><td>${state(m)}</td>
         <td>${safeUrl(m.invoiceUrl) ? `<a href="${esc(m.invoiceUrl)}" target="_blank" rel="noopener">Invoice</a>` : m.invoiceUrl ? "Invoice (demo)" : ""}</td></tr>`).join("")}</tbody></table></div>`;
  }

  function artworkHTML(o) {
    const list = o.artwork || [], open = Auth.ARTWORK_OPEN.includes(o.status);
    if (!list.length && !open) return "";
    const st = o.artworkStatus || "Not started";
    const row = a => {
      const what = { artwork: `Your artwork v${a.version}`, proof: `Print proof v${a.version}`, approval: "Proof approved", changes: "Changes requested" }[a.type];
      return `<li class="aw-${a.type}"><div><b>${what}</b> <small>${esc(a.by || "")} · ${fmtTime(a.at)}</small>${a.note ? `<div>${esc(a.note)}</div>` : ""}</div>
        ${safeUrl(a.url) ? `<a class="btn btn-ghost" href="${esc(a.url)}" target="_blank" rel="noopener">Open</a>` : a.url ? '<span class="sub">demo file</span>' : ""}</li>`;
    };
    const canSubmit = open && ["Not started", "Changes requested", "Approved"].includes(st) && st !== "Approved";
    return `<div class="sub-card"><h4>🎨 Packaging artwork <span class="status st-${slug(st)}">${esc(st)}</span></h4>
      ${list.length ? `<ul class="artwork">${list.map(row).join("")}</ul>` : '<p class="sub">Share your carton, label and leaflet artwork. The plant sends back a print proof for you to approve before printing.</p>'}
      ${st === "Proof sent" ? `<div class="decide no-print"><label>Comments (needed if you ask for changes)<textarea id="awNote" rows="2" maxlength="500"></textarea></label>
          <div class="decide-btns"><button class="btn btn-primary" id="awApprove">Approve proof</button><button class="btn btn-ghost" id="awChanges">Request changes</button></div>
          <div class="form-msg" id="awMsg"></div></div>` : ""}
      ${canSubmit ? `<form class="no-print" id="awForm"><div class="two">
          <label>Artwork link (https://…)<input name="url" type="url" required placeholder="Google Drive / WorkDrive / Dropbox link"></label>
          <label>Note<input name="note" maxlength="300" placeholder="Pack size, languages…"></label></div>
          <button class="btn btn-ghost" style="margin-top:10px">${list.some(a => a.type === "artwork") ? "Send revised artwork" : "Send artwork"}</button>
          <div class="form-msg" id="awMsg"></div></form>` : ""}
    </div>`;
  }

  function threadHTML(o) {
    const t = o.thread || [];
    return `<div class="sub-card no-print"><h4>💬 Messages with JollyRx</h4>
      ${t.length ? `<ul class="thread">${t.map(m => `<li class="from-${m.from}"><div class="bubble">${esc(m.text)}</div><small>${esc(m.from === "admin" ? "JollyRx team" : m.name)} · ${fmtTime(m.at)}</small></li>`).join("")}</ul>`
        : '<p class="sub">Questions about this request? Ask here – the team replies on this page and by email.</p>'}
      <form id="threadForm" class="thread-form"><textarea name="text" rows="2" maxlength="1000" required placeholder="Write a message…"></textarea>
        <button class="btn btn-primary">Send</button></form><div class="form-msg" id="threadMsg"></div></div>`;
  }

  function detailsHTML(o) {
    const d = o.details; if (!d) return "";
    const LABEL = { qty: "Quantity", purpose: "Purpose", address: "Delivery address", type: "Audit type", preferredDate: "Preferred date",
      org: "Auditing organisation", notes: "Notes", molecule: "Molecule", strength: "Strength", form: "Dosage form", volume: "Annual volume", market: "Target market",
      rfq_id: "Related order", batch_no: "Batch", category: "Problem", severity: "Severity", description: "Description", months: "Forecast" };
    return Object.entries(d).filter(([, v]) => v !== "" && v != null).map(([k, v]) => Array.isArray(v)
      ? `<dt>${esc(LABEL[k] || k)}</dt><dd>${v.map(m => `${esc(new Date(m.month + "-01T12:00:00").toLocaleDateString(undefined, { month: "short", year: "2-digit" }))}: <b>${Number(m.qty).toLocaleString()}</b>`).join(" · ")}</dd>` :
      `<dt>${esc(LABEL[k] || k)}</dt><dd>${esc(k === "preferredDate" ? fmtDate(v) : typeof v === "number" ? v.toLocaleString() : v)}</dd>`).join("");
  }

  function demoCanAdvance(o) {
    if (!DEMO) return false;
    if (((o.thread || []).slice(-1)[0] || {}).from === "buyer") return true;
    if (["Artwork received", "Changes requested"].includes(o.artworkStatus)) return true;
    if (o.po && (o.po.milestones || []).some(m => m.status !== "paid" && Auth.milestoneDue(o, m))) return true;
    if (STOPPED.includes(o.status) || DONE.includes(o.status) || OPEN_FOR_BUYER.includes(o.status)) return false;
    if (kindOf(o) === "rfq" && o.status === "Accepted") return !(o.vault || []).length;
    return true;
  }

  async function showTrack(id) {
    $("trackId").value = id;
    const out = $("trackResult");
    if (!id) { out.innerHTML = '<p class="sub">Enter an ID from your <a href="#orders">order history</a>.</p>'; return; }
    const [all, team] = await Promise.all([loadOrders(true), Auth.team().catch(() => ({ me: { role: "owner" } }))]);
    const role = (team.me && team.me.role) || "owner";
    const o = all.find(x => x.id.toUpperCase() === id.toUpperCase());
    if (!o) { out.innerHTML = `<div class="empty">No request “${esc(id)}” found in your account.</div>`; return; }
    markSeen(o); updateBell(all);
    const k = kindOf(o), p = product(o.node), steps = STEPS[k], reached = stepIndex(o);
    const title = k === "sourcing" ? esc((o.details || {}).molecule || "Sourcing request")
      : `${esc(o.node)} · ${esc(p ? p.molecule + ", " + p.form : "")}${o.qty ? " · " + esc(Number(o.qty).toLocaleString()) + " " + esc(p ? p.unit : "units") : ""}`;
    out.innerHTML = `<div class="track-card" id="printArea">
      <div class="track-top">
        <div><h3>${esc(o.id)} <span class="kind kind-${k}">${KINDS[k]}</span></h3><p class="sub" style="margin:4px 0 0">${title}</p></div>
        <div class="track-actions">${badge(o.status)}<button class="btn btn-ghost no-print" id="printBtn">⬇ PDF / Print</button></div>
      </div>
      ${isStopped(o) ? "" : `<div class="steps">${steps.map((s, i) => `<div class="${i <= reached ? "done" : ""}">${s}</div>`).join("")}</div>`}
      ${o.belowMoq ? `<p class="warn-note">↓ Below-MOQ quantity requested – the plant must approve it and a surcharge may apply.</p>` : ""}
      <dl class="rfq-meta">
        <dt>Requested</dt><dd>${fmtTime(o.created)}${o.createdBy && Auth.session() && o.createdBy !== Auth.session().user.email ? " by " + esc(o.buyer_name || o.createdBy) : ""}</dd>
        ${k === "rfq" ? `<dt>Target market</dt><dd>${esc(o.market || "—")}</dd>
        <dt>Required by</dt><dd>${o.deliveryBy ? fmtDate(o.deliveryBy) : "—"}</dd>
        <dt>Documents</dt><dd>${esc((o.docs || []).join(", ") || "—")}</dd>
        ${o.notes ? `<dt>Notes</dt><dd>${esc(o.notes)}</dd>` : ""}` : detailsHTML(o)}
      </dl>
      ${k === "rfq" ? quoteHTML(o, role) + poHTML(o) + paymentsHTML(o) + artworkHTML(o) + productionHTML(o) + vaultHTML(o) : ""}
      ${k === "rfq" && ["Dispatched", "Delivered"].includes(o.status) ? `<p class="no-print complaint-cta">Problem with this delivery? <button class="link-btn" id="complainBtn" style="display:inline">Report a quality issue →</button></p>` : ""}
      ${threadHTML(o)}
      ${o.status === "Accepted" && !o.po ? `<p class="ok-note">✔ Accepted${o.acceptedBy ? " by " + esc(o.acceptedBy) : ""}${o.ndaAcceptedAt ? " · NDA accepted " + fmtTime(o.ndaAcceptedAt) : ""}.</p>` : ""}
      <h4 style="margin:22px 0 12px;color:var(--navy)">History</h4>
      <ul class="timeline">${o.history.slice().reverse().map(h =>
        `<li><b>${esc(h.status)}</b><time>${fmtTime(h.at)}</time>${h.note ? `<div>${esc(h.note)}</div>` : ""}</li>`).join("")}</ul>
      ${demoCanAdvance(o) ? `<p class="demo-note no-print">Demo mode has no admin server. <button class="link-btn" id="demoNext" style="display:inline">Simulate the admin's next step →</button></p>` : ""}
    </div>`;
    wireTrack(o);
  }

  function wireTrack(o) {
    calcLanded();
    document.querySelectorAll("#trackResult .landed input").forEach(i => i.addEventListener("input", calcLanded));
    $("printBtn").onclick = () => window.print();
    const again = () => setTimeout(() => showTrack(o.id), 900);
    const act = async (fn, m) => {
      try { const r = await fn(); say(m, r.message, true); again(); }
      catch (err) { if (!handleAuthError(err)) say(m, err.message, false); }
    };
    if ($("demoNext")) $("demoNext").onclick = () => { Auth.demoAdvance(o.id); showTrack(o.id); };
    if ($("ndaLink")) $("ndaLink").onclick = e => { e.preventDefault(); alert(
      "JollyRx Mutual NDA (summary)\n\n1. Plant identity, address, licence and pricing shared after acceptance are confidential.\n" +
      "2. The buyer will not contact the plant directly to bypass JollyRx for 24 months.\n" +
      "3. Information is used only to evaluate and execute this supply.\n4. Obligations last 3 years from acceptance."); };
    const m = $("decideMsg");
    if ($("acceptBtn")) {
      $("acceptBtn").onclick = () => {
        if (!$("ndaTick").checked) return say(m, "Please tick the NDA box to accept the quote.", false);
        act(() => Auth.respondQuote(o.id, "accept", { nda: true }), m);
      };
      $("counterBtn").onclick = () => { const f = $("counterForm"); f.hidden = !f.hidden; if (!f.hidden) f.elements.target_price.focus(); };
      $("counterForm").addEventListener("submit", e => {
        e.preventDefault();
        const f = e.target.elements;
        act(() => Auth.respondQuote(o.id, "counter", { target_price: Number(f.target_price.value), lead_time: f.lead_time.value.trim(), message: f.message.value.trim() }), m);
      });
      $("declineBtn").onclick = () => {
        const reason = prompt("Optional: why are you declining? (price, lead time, …)");
        if (reason === null) return;
        act(() => Auth.respondQuote(o.id, "decline", { reason }), m);
      };
    }
    if ($("approveBtn")) {
      $("approveBtn").onclick = () => act(() => Auth.respondQuote(o.id, "approve", { nda: true }), m);
      $("rejectApprBtn").onclick = () => {
        const reason = prompt("Why are you rejecting this approval? (optional)");
        if (reason === null) return;
        act(() => Auth.respondQuote(o.id, "reject-approval", { reason }), m);
      };
    }
    $("threadForm").addEventListener("submit", e => {
      e.preventDefault();
      act(() => Auth.sendMessage(o.id, e.target.elements.text.value), $("threadMsg"));
    });
    if ($("awForm")) $("awForm").addEventListener("submit", e => {
      e.preventDefault();
      act(() => Auth.artwork(o.id, "submit", e.target.elements.url.value.trim(), e.target.elements.note.value.trim()), $("awMsg"));
    });
    if ($("awApprove")) {
      $("awApprove").onclick = () => act(() => Auth.artwork(o.id, "approve", "", $("awNote").value.trim()), $("awMsg"));
      $("awChanges").onclick = () => act(() => Auth.artwork(o.id, "changes", "", $("awNote").value.trim()), $("awMsg"));
    }
    if ($("complainBtn")) $("complainBtn").onclick = () =>
      openRequest("complaint", o.node, { rfq_id: o.id, batches: (o.batches || []).map(b => b.no) });
    if ($("poForm")) $("poForm").addEventListener("submit", e => {
      e.preventDefault();
      const f = e.target.elements;
      act(() => Auth.createPO(o.id, { number: f.number.value.trim(), terms: f.terms.value, plan: f.plan.value, address: f.address.value.trim(), billing: f.billing.value.trim() }), $("poMsg"));
    });
  }

  function calcLanded() {
    const out = $("lcOut"); if (!out) return;
    const goods = Number(out.dataset.goods), qty = Number(out.dataset.qty), cur = out.dataset.cur;
    const freight = +$("lcFreight").value || 0, ins = (+$("lcIns").value || 0) / 100 * goods;
    const cif = goods + freight + ins, duty = (+$("lcDuty").value || 0) / 100 * cif, other = +$("lcOther").value || 0;
    const total = cif + duty + other;
    out.innerHTML = `CIF value ${money(cif.toFixed(2), cur)} + duty ${money(duty.toFixed(2), cur)} + other ${money(other.toFixed(2), cur)}
      = <b>Landed cost ${money(total.toFixed(2), cur)}</b> · <b>${money((total / qty).toFixed(4), cur)} per unit</b>`;
  }

  /* ----- My account: profile, dashboard, team ----- */
  async function showAccount() {
    const [a, orders, team] = await Promise.all([Auth.account(), loadOrders(true), Auth.team()]);
    const role = (team.me && team.me.role) || a.role || "owner";
    $("profile").innerHTML = `
      <dt>Name</dt><dd>${esc(a.name)}</dd>
      <dt>Email</dt><dd>${esc(a.email)}</dd>
      <dt>Company</dt><dd>${esc(a.company || team.company.name || "—")}</dd>
      <dt>Role</dt><dd><span class="role role-${esc(role)}">${esc(role)}</span></dd>
      <dt>Account</dt><dd>${a.status === "approved" ? '<span class="status st-accepted">Approved</span>' : badge(a.status)}</dd>
      <dt>Member since</dt><dd>${fmtDate(a.createdAt)}</dd>`;
    renderDashboard(orders);
    renderTeam(team, role);
  }

  function renderDashboard(orders) {
    const open = orders.filter(o => !DONE.includes(o.status)).length;
    const waiting = orders.filter(o => OPEN_FOR_BUYER.includes(o.status) && !Auth.quoteExpired(o)).length;
    const pos = orders.filter(o => o.po).length;
    $("kpis").innerHTML = [["Total requests", orders.length], ["Open", open], ["Waiting for you", waiting], ["Purchase orders", pos]]
      .map(([l, v]) => `<div class="kpi"><strong>${v}</strong><span>${l}</span></div>`).join("");

    // Requests by status – horizontal meters, one hue, sorted by count
    const byStatus = {};
    orders.forEach(o => (byStatus[o.status] = (byStatus[o.status] || 0) + 1));
    const rows = Object.entries(byStatus).sort((x, y) => y[1] - x[1]);
    const max = Math.max(1, ...rows.map(r => r[1]));
    $("chartStatus").innerHTML = rows.length ? rows.map(([s, n]) =>
      `<div class="meter"><span class="m-label">${esc(s)}</span><span class="m-track"><span class="m-fill" style="width:${(n / max * 100).toFixed(1)}%"></span></span><span class="m-val">${n}</span></div>`).join("")
      : '<p class="sub">No requests yet.</p>';

    // Requests per month – last 6 months, columns with hover tooltip
    const months = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({ key: d.getFullYear() + "-" + d.getMonth(), label: d.toLocaleDateString(undefined, { month: "short" }),
                    long: d.toLocaleDateString(undefined, { month: "long", year: "numeric" }), n: 0 });
    }
    orders.forEach(o => {
      const d = new Date(o.created), m = months.find(x => x.key === d.getFullYear() + "-" + d.getMonth());
      if (m) m.n++;
    });
    const mMax = Math.max(1, ...months.map(m => m.n));
    $("chartMonths").innerHTML = months.map(m =>
      `<div class="col" tabindex="0" data-tip="${esc(m.long)}: ${m.n} request${m.n === 1 ? "" : "s"}">
        <span class="c-val">${m.n || ""}</span><span class="c-bar" style="height:${m.n ? Math.max(4, m.n / mMax * 100) : 0}%"></span><span class="c-label">${esc(m.label)}</span></div>`).join("");

    $("dashTable").innerHTML = `<table class="mini-table"><thead><tr><th>Status</th><th>Requests</th></tr></thead><tbody>${rows.map(([s, n]) => `<tr><td>${esc(s)}</td><td>${n}</td></tr>`).join("") || '<tr><td colspan="2">—</td></tr>'}</tbody></table>
      <table class="mini-table"><thead><tr><th>Month</th><th>Requests</th></tr></thead><tbody>${months.map(m => `<tr><td>${esc(m.long)}</td><td>${m.n}</td></tr>`).join("")}</tbody></table>`;
  }
  // tooltip for the month columns (mouse + keyboard)
  const tip = $("chartTip"), chartMonths = $("chartMonths");
  const showTip = col => {
    tip.textContent = col.dataset.tip; tip.hidden = false;
    const box = chartMonths.getBoundingClientRect(), r = col.getBoundingClientRect();
    tip.style.left = (r.left - box.left + r.width / 2) + "px";
  };
  chartMonths.addEventListener("mouseover", e => { const c = e.target.closest(".col"); if (c) showTip(c); });
  chartMonths.addEventListener("focusin", e => { const c = e.target.closest(".col"); if (c) showTip(c); });
  chartMonths.addEventListener("mouseleave", () => (tip.hidden = true));
  chartMonths.addEventListener("focusout", () => (tip.hidden = true));

  function renderTeam(team, role) {
    $("teamName").textContent = team.company.name || "Your company";
    $("teamList").innerHTML = team.members.map(m =>
      `<li><div><b>${esc(m.name)}</b><small>${esc(m.email)}</small></div><span class="role role-${esc(m.role)}">${esc(m.role)}</span></li>`).join("") +
      (team.invites || []).map(i => `<li class="pending"><div><b>${esc(i.email)}</b><small>Invitation pending</small></div><span class="role role-${esc(i.role)}">${esc(i.role)}</span></li>`).join("");
    const owner = role === "owner";
    $("inviteForm").hidden = !owner;
    $("limitForm").elements.limit.value = team.company.limit || 0;
    [...$("limitForm").elements].forEach(el => (el.disabled = !owner));
    $("teamAdmin").querySelector(".owner-note")?.remove();
    if (!owner) $("teamAdmin").insertAdjacentHTML("afterbegin",
      `<p class="sub owner-note">Only the account owner can invite colleagues or change the approval limit${team.company.limit ? ` (currently ${Number(team.company.limit).toLocaleString()})` : ""}.</p>`);
  }
  $("inviteForm").addEventListener("submit", async e => {
    e.preventDefault();
    const f = e.target, m = f.querySelector(".form-msg");
    say(m, "Sending…");
    try { const r = await Auth.invite(f.elements.email.value.trim().toLowerCase(), f.elements.role.value); say(m, r.message, true); f.reset(); renderTeam(await Auth.team(), "owner"); }
    catch (err) { if (!handleAuthError(err)) say(m, err.message, false); }
  });
  $("limitForm").addEventListener("submit", async e => {
    e.preventDefault();
    const f = e.target, m = f.querySelector(".form-msg");
    try { const r = await Auth.setLimit(Number(f.elements.limit.value)); say(m, r.message, true); }
    catch (err) { if (!handleAuthError(err)) say(m, err.message, false); }
  });

  /* ----- Settings ----- */
  const profileForm = $("profileForm"), passwordForm = $("passwordForm");
  async function showSettings() {
    const a = await Auth.account();
    profileForm.elements.name.value = a.name; profileForm.elements.company.value = a.company || ""; profileForm.elements.email.value = a.email;
    profileForm.querySelector(".form-msg").textContent = "";
    passwordForm.reset(); passwordForm.querySelector(".form-msg").textContent = "";
    $("demoRoleCard").hidden = !DEMO;
    if (DEMO) $("demoRole").value = Auth.demoRole();
  }
  $("demoRole").addEventListener("change", e => {
    Auth.demoRole(e.target.value);
    e.target.closest(".card").querySelector(".sub").textContent = `You are now acting as: ${e.target.value}. Open a quote to see what this role can do.`;
  });
  profileForm.addEventListener("submit", async e => {
    e.preventDefault();
    const m = profileForm.querySelector(".form-msg");
    say(m, "Saving…");
    try {
      const res = await Auth.updateAccount(profileForm.elements.name.value.trim(), profileForm.elements.company.value.trim());
      say(m, res.message, true);
      renderAuth();   // refresh the welcome name
    } catch (err) { if (!handleAuthError(err)) say(m, err.message, false); }
  });
  passwordForm.addEventListener("submit", async e => {
    e.preventDefault();
    const m = passwordForm.querySelector(".form-msg"), f = passwordForm;
    if (f.elements.password.value !== f.elements.confirm.value) return say(m, "New passwords do not match.", false);
    say(m, "Updating…");
    try {
      const res = await Auth.changePassword(f.elements.current.value, f.elements.password.value);
      say(m, res.message, true); f.reset();
    } catch (err) { if (!handleAuthError(err)) say(m, err.message, false); }
  });

  /* ----- Contact admin ----- */
  const contactForm = $("contactForm");
  async function showContact() {
    const sel = contactForm.elements.rfq_id, keep = sel.value;
    sel.length = 1;
    (await loadOrders()).forEach(o => sel.add(new Option(`${o.id} – ${o.node || (o.details || {}).molecule || KINDS[kindOf(o)]} (${o.status})`, o.id)));
    sel.value = keep;
  }
  contactForm.addEventListener("submit", async e => {
    e.preventDefault();
    const m = contactForm.querySelector(".form-msg"), f = contactForm;
    say(m, "Sending…");
    try {
      const res = await Auth.contactAdmin(f.elements.subject.value.trim(), f.elements.message.value.trim(), f.elements.rfq_id.value);
      say(m, res.message, true); f.reset();
    } catch (err) { if (!handleAuthError(err)) say(m, err.message, false); }
  });

  route();
  if (Auth.session()) loadOrders().then(updateBell).catch(() => {});
})();
