/* Products page: cards, search/filters, compare, RFQ list (quote cart), RFQ popup. Navbar for buyers. */
const catalog = document.getElementById("catalog");
const searchBox = document.getElementById("search");
const fCert = document.getElementById("fCert");
const fForm = document.getElementById("fForm");
const fMarket = document.getElementById("fMarket");
const escHTML = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Filter options come from the data itself
[...new Set(FORMULATIONS.map(f => f.cert))].forEach(v => fCert.add(new Option(v, v)));
[...new Set(FORMULATIONS.map(f => f.form))].forEach(v => fForm.add(new Option(v, v)));
[...new Set(FORMULATIONS.flatMap(f => f.markets))].forEach(v => fMarket.add(new Option(v, v)));

/* ----- State kept in the browser ----- */
let compareSet = new Set();
// Named RFQ lists: { lists: { "My RFQ list": [{ node, qty }] }, active: "My RFQ list" }
const LISTS_KEY = "rfq_lists";
let listStore = JSON.parse(localStorage.getItem(LISTS_KEY) || "null") ||
  { lists: { "My RFQ list": JSON.parse(localStorage.getItem("rfq_list") || "[]") }, active: "My RFQ list" };
let rfqList = listStore.lists[listStore.active] || [];
const saveList = () => { listStore.lists[listStore.active] = rfqList; localStorage.setItem(LISTS_KEY, JSON.stringify(listStore)); };
const fCountry = document.getElementById("fCountry");
const onlyEligible = document.getElementById("onlyEligible");
Object.keys(COUNTRY_RULES).sort().forEach(c => fCountry.add(new Option(c, c)));

function renderProducts() {
  const q = searchBox.value.trim().toLowerCase();
  const list = FORMULATIONS.filter(f =>
    (!q || [f.node, f.molecule, f.form, f.cert, f.pharmacopeia, f.region, f.markets.join(" ")].join(" ").toLowerCase().includes(q)) &&
    (!fCert.value || f.cert === fCert.value) &&
    (!fForm.value || f.form === fForm.value) &&
    (!fMarket.value || f.markets.includes(fMarket.value)) &&
    (!fCountry.value || !onlyEligible.checked || eligibility(f, fCountry.value).ok));
  catalog.innerHTML = "";
  list.forEach(f => {
    const el = document.createElement("article");
    el.className = "card node-card";
    el.innerHTML = nodeCardHTML(f, "shop");
    el.querySelector(".cmp").checked = compareSet.has(f.node);
    const inList = rfqList.some(x => x.node === f.node);
    const add = el.querySelector(".add-list");
    add.textContent = inList ? "✓ In list" : "+ RFQ list";
    add.classList.toggle("in-list", inList);
    if (fCountry.value) {                     // market eligibility badge
      const r = eligibility(f, fCountry.value);
      const tag = document.createElement("p");
      tag.className = "elig " + (r.ok ? "elig-ok" : "elig-no");
      tag.textContent = (r.ok ? "✔ Eligible for " : "✖ Not eligible for ") + fCountry.value + " – " + r.why;
      el.querySelector(".badges").after(tag);
    }
    catalog.appendChild(el);
  });
  document.getElementById("noResults").hidden = list.length > 0;
  document.getElementById("resultCount").textContent =
    list.length === FORMULATIONS.length ? `${list.length} formulations` : `${list.length} of ${FORMULATIONS.length} formulations`;
}
[searchBox, fCert, fForm, fMarket, onlyEligible].forEach(el => el.addEventListener("input", renderProducts));
fCountry.addEventListener("input", () => {
  const r = COUNTRY_RULES[fCountry.value];
  document.getElementById("eligWrap").hidden = !r;
  if (!r) onlyEligible.checked = false;
  const note = document.getElementById("eligNote");
  note.hidden = !r;
  if (r) note.textContent = `${fCountry.value} (${r.market}): ${r.note}. Guidance only – always confirm with the regulator.`;
  renderProducts();
});

/* ----- Bottom tray (compare + RFQ list) ----- */
function renderTray() {
  const c = compareSet.size, n = rfqList.length;
  document.getElementById("cmpPart").hidden = c === 0;
  document.getElementById("cmpLabel").textContent = `${c} selected to compare`;
  document.getElementById("cmpGo").disabled = c < 2;
  const names = Object.keys(listStore.lists), multi = names.length > 1;
  document.getElementById("listPart").hidden = n === 0 && !multi;
  const sel = document.getElementById("listSel");
  sel.innerHTML = names.map(nm => `<option${nm === listStore.active ? " selected" : ""}>${escHTML(nm)}</option>`).join("");
  sel.hidden = !multi;
  document.getElementById("listLabel").textContent = `🧾 ${multi ? "" : "RFQ list: "}${n} product${n === 1 ? "" : "s"}`;
  document.getElementById("listGo").disabled = n === 0;
  document.getElementById("tray").hidden = c === 0 && n === 0 && !multi;
}

/* ----- Compare ----- */
const CMP_ROWS = [["Molecule", "molecule"], ["Dosage form", "form"], ["Certification", "cert"], ["MOQ", "moq"],
  ["Pharmacopeia", "pharmacopeia"], ["Dossier", "dossier"], ["Lead time", "leadTime"], ["Capacity", "capacity"],
  ["Region", "region"], ["Markets", f => f.markets.join(", ")], ["Packaging", "packaging"],
  ["Typical reply", "responseTime"], ["Last audit", f => fmtAudit(f.lastAudit)]];

function openCompare() {
  const nodes = [...compareSet].map(findNode);
  document.getElementById("cmpTable").innerHTML =
    `<thead><tr><th></th>${nodes.map(f => `<th>${f.node}</th>`).join("")}</tr></thead><tbody>` +
    CMP_ROWS.map(([label, key]) => `<tr><td><b>${label}</b></td>${nodes.map(f =>
      `<td>${escHTML(typeof key === "function" ? key(f) : f[key])}</td>`).join("")}</tr>`).join("") +
    `<tr><td></td>${nodes.map(f => `<td><button class="btn btn-primary rfq" data-node="${f.node}">Request quote</button></td>`).join("")}</tr></tbody>`;
  document.getElementById("cmpOverlay").classList.add("open");
}
document.getElementById("cmpGo").onclick = openCompare;
document.getElementById("cmpClose").onclick = () => document.getElementById("cmpOverlay").classList.remove("open");
document.getElementById("cmpClear").onclick = () => { compareSet.clear(); renderProducts(); renderTray(); };
document.getElementById("cmpTable").addEventListener("click", e => {
  const b = e.target.closest(".rfq"); if (!b) return;
  document.getElementById("cmpOverlay").classList.remove("open");
  openRFQ([{ node: b.dataset.node }]);
});

/* ----- RFQ list ----- */
document.getElementById("listGo").onclick = () => openRFQ(rfqList);
document.getElementById("listClear").onclick = () => {
  // clearing an extra named list removes it; the last list is just emptied
  if (Object.keys(listStore.lists).length > 1) {
    if (!confirm(`Delete the list “${listStore.active}”?`)) return;
    delete listStore.lists[listStore.active];
    listStore.active = Object.keys(listStore.lists)[0];
    rfqList = listStore.lists[listStore.active];
  } else rfqList = [];
  saveList(); renderProducts(); renderTray();
};
document.getElementById("listSel").onchange = e => {
  listStore.active = e.target.value; rfqList = listStore.lists[listStore.active] || []; saveList(); renderProducts(); renderTray();
};
document.getElementById("listNew").onclick = () => {
  const name = (prompt("Name for the new RFQ list (e.g. “Africa tender Q1”)") || "").trim().slice(0, 40);
  if (!name) return;
  if (listStore.lists[name]) { alert("A list with that name already exists."); return; }
  listStore.lists[name] = []; listStore.active = name; rfqList = []; saveList(); renderProducts(); renderTray();
};

/* ----- CSV upload: "node,quantity" per line (header optional) ----- */
document.getElementById("csvBtn").onclick = () => document.getElementById("csvFile").click();
document.getElementById("csvFile").onchange = async e => {
  const file = e.target.files[0]; e.target.value = "";
  if (!file) return;
  const added = [], skipped = [];
  (await file.text()).split(/\r?\n/).forEach((line, i) => {
    const [rawNode, rawQty] = line.split(/[,;\t]/).map(x => (x || "").trim());
    if (!rawNode || (i === 0 && /node/i.test(rawNode))) return;            // blank line or header
    const f = findNode(rawNode.toUpperCase()), qty = Number(String(rawQty || "").replace(/[^0-9.]/g, ""));
    if (!f) { skipped.push(`line ${i + 1}: unknown node “${rawNode}”`); return; }
    const item = { node: f.node, qty: qty > 0 ? Math.round(qty) : undefined };
    rfqList = rfqList.filter(x => x.node !== f.node).concat(item);
    added.push(f.node + (item.qty ? " × " + item.qty.toLocaleString() : ""));
  });
  saveList(); renderProducts(); renderTray();
  alert(`${added.length} product(s) added to “${listStore.active}”` + (added.length ? ":\n" + added.join("\n") : "") +
        (skipped.length ? "\n\nSkipped:\n" + skipped.join("\n") : ""));
};

catalog.addEventListener("change", e => {
  const c = e.target.closest(".cmp"); if (!c) return;
  if (c.checked && compareSet.size >= 3) { c.checked = false; alert("You can compare up to 3 nodes."); return; }
  c.checked ? compareSet.add(c.dataset.node) : compareSet.delete(c.dataset.node);
  renderTray();
});
catalog.addEventListener("click", e => {
  const add = e.target.closest(".add-list");
  if (add) {
    const node = add.dataset.node;
    rfqList = rfqList.some(x => x.node === node) ? rfqList.filter(x => x.node !== node) : [...rfqList, { node }];
    saveList(); renderProducts(); renderTray();
    return;
  }
  const b = e.target.closest(".rfq");
  if (b) { openRFQ([{ node: b.dataset.node }]); return; }
  // anywhere else on the card (not the compare tick) opens the full details
  if (e.target.closest(".compare-tick")) return;
  const card = e.target.closest(".node-card");
  if (card) openDetails(card.querySelector(".cmp").dataset.node);
});

/* ----- Product details popup ----- */
const detailOverlay = document.getElementById("detailOverlay");
let detailNode = "";
function syncDetailButtons() {
  const inList = rfqList.some(x => x.node === detailNode);
  document.getElementById("dList").textContent = inList ? "✓ In RFQ list" : "+ RFQ list";
  document.getElementById("dList").classList.toggle("in-list", inList);
  document.getElementById("dCmp").checked = compareSet.has(detailNode);
}
function openDetails(node) {
  detailNode = node;
  document.getElementById("detailBody").innerHTML = nodeDetailsHTML(findNode(node));
  syncDetailButtons();
  detailOverlay.classList.add("open");
}
const closeDetails = () => detailOverlay.classList.remove("open");
document.getElementById("dClose").onclick = closeDetails;
detailOverlay.addEventListener("click", e => { if (e.target === detailOverlay) closeDetails(); });
document.getElementById("dRfq").onclick = () => { closeDetails(); openRFQ([{ node: detailNode }]); };
document.getElementById("dSample").onclick = () => { closeDetails(); openRequest("sample", detailNode); };
document.getElementById("dAudit").onclick = () => { closeDetails(); openRequest("audit", detailNode); };
document.getElementById("dForecast").onclick = () => { closeDetails(); openRequest("forecast", detailNode); };
document.getElementById("sourcingBtn").onclick = () => openRequest("sourcing");
document.getElementById("dList").onclick = () => {
  rfqList = rfqList.some(x => x.node === detailNode) ? rfqList.filter(x => x.node !== detailNode) : [...rfqList, { node: detailNode }];
  saveList(); renderProducts(); renderTray(); syncDetailButtons();
};
document.getElementById("dCmp").onchange = e => {
  if (e.target.checked && compareSet.size >= 3) { e.target.checked = false; alert("You can compare up to 3 nodes."); return; }
  e.target.checked ? compareSet.add(detailNode) : compareSet.delete(detailNode);
  renderProducts(); renderTray();
};

/* ----- Navbar ----- */
const navMenu = document.getElementById("menu");
const authLink = document.getElementById("authLink");
const PORTAL_LINKS = [["products", "Products"], ["orders", "Orders"], ["track", "Track"],
                      ["account", "Account"], ["settings", "Settings"], ["contact", "Contact admin"]];

function renderAuth() {
  const s = Auth.session();
  document.documentElement.classList.toggle("logged-in", !!s);
  authLink.textContent = s ? "Log out" : "Log in";
  authLink.href = s ? "#" : "login.html";
  if (s) navMenu.innerHTML = PORTAL_LINKS.map(([v, t]) => `<li><a href="#${v}" data-nav="${v}">${t}</a></li>`).join("");
  document.getElementById("welcome").textContent = s
    ? "Welcome, " + Auth.displayName(s) + ". Compare nodes, build an RFQ list, or request a quote."
    : "";
}
authLink.addEventListener("click", e => {
  if (Auth.session()) { e.preventDefault(); Auth.logout(); location.href = "index.html"; }
});

/* ----- RFQ popup (one or many products) ----- */
const overlay = document.getElementById("overlay");
const form = document.getElementById("rfqForm");
const msg = document.getElementById("msg");
const itemsBox = document.getElementById("rfqItems");
const cap = mountCaptcha(document.getElementById("captcha"), { lazy: true });
TARGET_MARKETS.forEach(m => document.getElementById("marketSel").add(new Option(m, m)));
document.getElementById("docChecks").innerHTML = DOC_TYPES.map(d =>
  `<label class="check"><input type="checkbox" name="docs" value="${d}"> ${d}</label>`).join("");
document.getElementById("deliveryBy").min = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
let popupItems = [];

function itemRow(it) {
  const f = findNode(it.node);
  return `<div class="rfq-item" data-node="${f.node}">
    <div><b>${f.node}</b><small>${escHTML(f.molecule)} · ${escHTML(f.form)} · ${escHTML(f.cert)}</small></div>
    <label class="qty-label">Quantity (${f.unit})
      <input type="number" class="qty" min="1" step="1" value="${it.qty || f.moqQty}" required>
      <span class="moq-hint">Minimum: ${f.moqQty.toLocaleString()} ${f.unit}</span>
    </label>
    ${popupItems.length > 1 ? `<button type="button" class="link-btn remove-item" title="Remove">✕</button>` : ""}
  </div>`;
}
function renderItems() {
  itemsBox.innerHTML = popupItems.map(itemRow).join("");
  itemsBox.querySelectorAll(".qty").forEach(q => q.dispatchEvent(new Event("input", { bubbles: true })));
  document.getElementById("rfqSubmit").textContent = popupItems.length > 1 ? `Submit ${popupItems.length} RFQs` : "Submit RFQ";
}
itemsBox.addEventListener("click", e => {
  const r = e.target.closest(".remove-item"); if (!r) return;
  const node = r.closest(".rfq-item").dataset.node;
  popupItems = popupItems.filter(x => x.node !== node); renderItems();
});
// Live MOQ check
itemsBox.addEventListener("input", e => {
  const inp = e.target.closest(".qty"); if (!inp) return;
  const f = findNode(inp.closest(".rfq-item").dataset.node), hint = inp.nextElementSibling;
  const low = Number(inp.value) < f.moqQty;
  hint.textContent = low ? `Below MOQ (${f.moqQty.toLocaleString()} ${f.unit}) – tick the exception box below` : `Minimum: ${f.moqQty.toLocaleString()} ${f.unit}`;
  hint.classList.toggle("warn", low);
  syncBelowMoq();
});
// show the "request below MOQ" box only when some quantity is below its MOQ
function syncBelowMoq() {
  const any = [...itemsBox.querySelectorAll(".rfq-item")].some(r => Number(r.querySelector(".qty").value) < findNode(r.dataset.node).moqQty);
  document.getElementById("belowMoqWrap").hidden = !any;
}

// items: [{ node, qty? }]  – also used by "Request again" in Orders
function openRFQ(items) {
  const s = Auth.session();
  if (!s) {
    // Guests get the quick RFQ popup (Buyer Name, Email, Target Quantity); in demo mode they log in instead
    if (CONFIG.API_BASE && window.JollyRFQ) { JollyRFQ.open(items[0].node); return; }
    location.href = "login.html"; return;
  }
  if (location.hash && location.hash !== "#products") location.hash = "products";
  popupItems = items.map(x => ({ node: x.node, qty: x.qty }));
  form.reset();
  renderItems();
  msg.textContent = "";
  form.elements.buyer_name.value = Auth.displayName(s);
  document.getElementById("buyerEmail").textContent = s.user.email;
  cap.reset();
  overlay.classList.add("open");
}
document.getElementById("cancel").onclick = () => overlay.classList.remove("open");
overlay.addEventListener("click", e => { if (e.target === overlay) overlay.classList.remove("open"); });

form.addEventListener("submit", async e => {
  e.preventDefault();
  const items = [...itemsBox.querySelectorAll(".rfq-item")].map(r => ({
    masked_node_id: r.dataset.node, target_qty: Number(r.querySelector(".qty").value) }));
  const payload = {
    buyer_name: form.elements.buyer_name.value.trim(), items,
    market: form.elements.market.value, delivery_by: form.elements.delivery_by.value,
    docs: [...form.querySelectorAll('input[name="docs"]:checked')].map(c => c.value),
    notes: form.elements.notes.value.trim(),
    below_moq_ok: form.elements.below_moq_ok.checked
  };
  msg.style.color = "#5f7586";
  msg.textContent = "Submitting…";
  try {
    const low = items.find(it => it.target_qty < findNode(it.masked_node_id).moqQty);
    if (low && !payload.below_moq_ok) throw new Error(`${low.masked_node_id}: quantity is below the minimum order. Tick “Request below MOQ” to ask for an exception.`);
    const res = await Auth.submitRFQ(payload, cap.payload());
    const ids = res.ids || [res.id];
    // anything just requested leaves the RFQ list
    rfqList = rfqList.filter(x => !items.some(it => it.masked_node_id === x.node)); saveList();
    renderProducts(); renderTray();
    msg.style.color = "#1c7c82";
    msg.textContent = `${ids.length > 1 ? ids.length + " RFQs" : "RFQ " + ids[0]} submitted. Track ${ids.length > 1 ? "them" : "it"} under Orders.`;
    setTimeout(() => overlay.classList.remove("open"), 2400);
  } catch (err) {
    msg.style.color = "#b3261e";
    msg.textContent = err.message;
    renderAuth();
    cap.reset();
    if (!Auth.session()) setTimeout(() => (location.href = "login.html"), 1200);
  }
});

renderAuth();
renderProducts();
renderTray();
