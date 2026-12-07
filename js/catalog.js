const catalog = document.getElementById("catalog");
const searchBox = document.getElementById("search");
const fCert = document.getElementById("fCert");
const fForm = document.getElementById("fForm");
const fMarket = document.getElementById("fMarket");
const escHTML = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );

[...new Set(FORMULATIONS.map((f) => f.cert))].forEach((v) => fCert.add(new Option(v, v)));
[...new Set(FORMULATIONS.map((f) => f.form))].forEach((v) => fForm.add(new Option(v, v)));
[...new Set(FORMULATIONS.flatMap((f) => f.markets))].forEach((v) => fMarket.add(new Option(v, v)));

let compareSet = new Set();
const LISTS_KEY = "rfq_lists";
let listStore = JSON.parse(localStorage.getItem(LISTS_KEY) || "null") || {
  lists: { "My RFQ list": JSON.parse(localStorage.getItem("rfq_list") || "[]") },
  active: "My RFQ list"
};
let rfqList = listStore.lists[listStore.active] || [];
const saveList = () => {
  listStore.lists[listStore.active] = rfqList;
  localStorage.setItem(LISTS_KEY, JSON.stringify(listStore));
};
const fCountry = document.getElementById("fCountry");
const onlyEligible = document.getElementById("onlyEligible");
Object.keys(COUNTRY_RULES)
  .sort()
  .forEach((c) => fCountry.add(new Option(c, c)));

function renderProducts() {
  const q = searchBox.value.trim().toLowerCase();
  const list = FORMULATIONS.filter(
    (f) =>
      (!q ||
        [f.node, f.molecule, f.form, f.cert, f.pharmacopeia, f.region, f.markets.join(" ")]
          .join(" ")
          .toLowerCase()
          .includes(q)) &&
      (!fCert.value || f.cert === fCert.value) &&
      (!fForm.value || f.form === fForm.value) &&
      (!fMarket.value || f.markets.includes(fMarket.value)) &&
      (!fCountry.value || !onlyEligible.checked || eligibility(f, fCountry.value).ok)
  );
  catalog.innerHTML = "";
  list.forEach((f) => {
    const el = document.createElement("article");
    el.className = "card node-card";
    el.innerHTML = nodeCardHTML(f, "shop");
    el.querySelector(".cmp").checked = compareSet.has(f.node);
    const inList = rfqList.some((x) => x.node === f.node);
    const add = el.querySelector(".add-list");
    add.textContent = inList ? "✓ In list" : "+ RFQ list";
    add.classList.toggle("in-list", inList);
    if (fCountry.value) {
      const r = eligibility(f, fCountry.value);
      const tag = document.createElement("p");
      tag.className = "elig " + (r.ok ? "elig-ok" : "elig-no");
      tag.textContent =
        (r.ok ? "✔ Eligible for " : "✖ Not eligible for ") + fCountry.value + " – " + r.why;
      el.querySelector(".badges").after(tag);
    }
    catalog.appendChild(el);
  });
  document.getElementById("noResults").hidden = list.length > 0;
  document.getElementById("resultCount").textContent =
    list.length === FORMULATIONS.length
      ? `${list.length} formulations`
      : `${list.length} of ${FORMULATIONS.length} formulations`;
}
[searchBox, fCert, fForm, fMarket, onlyEligible].forEach((el) =>
  el.addEventListener("input", renderProducts)
);
fCountry.addEventListener("input", () => {
  const r = COUNTRY_RULES[fCountry.value];
  document.getElementById("eligWrap").hidden = !r;
  if (!r) onlyEligible.checked = false;
  const note = document.getElementById("eligNote");
  note.hidden = !r;
  if (r)
    note.textContent =
      `${fCountry.value} (${r.market}): ${r.note}. Guidance only – always` +
      ` confirm with the regulator.`;
  renderProducts();
});

function renderTray() {
  const c = compareSet.size,
    n = rfqList.length;
  document.getElementById("cmpPart").hidden = c === 0;
  document.getElementById("cmpLabel").textContent = `${c} selected to compare`;
  document.getElementById("cmpGo").disabled = c < 2;
  const names = Object.keys(listStore.lists),
    multi = names.length > 1;
  document.getElementById("listPart").hidden = n === 0 && !multi;
  const sel = document.getElementById("listSel");
  sel.innerHTML = names
    .map((nm) => `<option${nm === listStore.active ? " selected" : ""}>${escHTML(nm)}</option>`)
    .join("");
  sel.hidden = !multi;
  document.getElementById("listLabel").textContent =
    `🧾 ${multi ? "" : "RFQ list: "}${n} product${n === 1 ? "" : "s"}`;
  document.getElementById("listGo").disabled = n === 0;
  document.getElementById("tray").hidden = c === 0 && n === 0 && !multi;
}

const CMP_ROWS = [
  ["Molecule", "molecule"],
  ["Dosage form", "form"],
  ["Certification", "cert"],
  ["MOQ", "moq"],
  ["Pharmacopeia", "pharmacopeia"],
  ["Dossier", "dossier"],
  ["Lead time", "leadTime"],
  ["Capacity", "capacity"],
  ["Region", "region"],
  ["Markets", (f) => f.markets.join(", ")],
  ["Packaging", "packaging"],
  ["Typical reply", "responseTime"],
  ["Last audit", (f) => fmtAudit(f.lastAudit)]
];

function openCompare() {
  const nodes = [...compareSet].map(findNode);
  document.getElementById("cmpTable").innerHTML =
    `<thead><tr><th></th>${nodes.map((f) => `<th>${f.node}</th>`).join("")}</tr></thead><tbody>` +
    CMP_ROWS.map(
      ([label, key]) =>
        `<tr><td><b>${label}</b></td>${nodes
          .map((f) => `<td>${escHTML(typeof key === "function" ? key(f) : f[key])}</td>`)
          .join("")}</tr>`
    ).join("") +
    `<tr><td></td>${nodes
      .map(
        (f) =>
          `<td><button class="btn btn-primary rfq"` +
          ` data-node="${f.node}">Request quote</button></td>`
      )
      .join("")}</tr></tbody>`;
  document.getElementById("cmpOverlay").classList.add("open");
}
document.getElementById("cmpGo").onclick = openCompare;
document.getElementById("cmpClose").onclick = () =>
  document.getElementById("cmpOverlay").classList.remove("open");
document.getElementById("cmpClear").onclick = () => {
  compareSet.clear();
  renderProducts();
  renderTray();
};
document.getElementById("cmpTable").addEventListener("click", (e) => {
  const b = e.target.closest(".rfq");
  if (!b) return;
  document.getElementById("cmpOverlay").classList.remove("open");
  openRFQ([{ node: b.dataset.node }]);
});

document.getElementById("listGo").onclick = () => openRFQ(rfqList);
document.getElementById("listClear").onclick = () => {
  if (Object.keys(listStore.lists).length > 1) {
    if (!confirm(`Delete the list “${listStore.active}”?`)) return;
    delete listStore.lists[listStore.active];
    listStore.active = Object.keys(listStore.lists)[0];
    rfqList = listStore.lists[listStore.active];
  } else rfqList = [];
  saveList();
  renderProducts();
  renderTray();
};
document.getElementById("listSel").onchange = (e) => {
  listStore.active = e.target.value;
  rfqList = listStore.lists[listStore.active] || [];
  saveList();
  renderProducts();
  renderTray();
};
document.getElementById("listNew").onclick = () => {
  const name = (prompt("Name for the new RFQ list (e.g. “Africa tender Q1”)") || "")
    .trim()
    .slice(0, 40);
  if (!name) return;
  if (listStore.lists[name]) {
    alert("A list with that name already exists.");
    return;
  }
  listStore.lists[name] = [];
  listStore.active = name;
  rfqList = [];
  saveList();
  renderProducts();
  renderTray();
};

document.getElementById("csvBtn").onclick = () => document.getElementById("csvFile").click();
document.getElementById("csvFile").onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const added = [],
    skipped = [];
  (await file.text()).split(/\r?\n/).forEach((line, i) => {
    const [rawNode, rawQty] = line.split(/[,;\t]/).map((x) => (x || "").trim());
    if (!rawNode || (i === 0 && /node/i.test(rawNode))) return;
    const f = findNode(rawNode.toUpperCase()),
      qty = Number(String(rawQty || "").replace(/[^0-9.]/g, ""));
    if (!f) {
      skipped.push(`line ${i + 1}: unknown node “${rawNode}”`);
      return;
    }
    const item = { node: f.node, qty: qty > 0 ? Math.round(qty) : undefined };
    rfqList = rfqList.filter((x) => x.node !== f.node).concat(item);
    added.push(f.node + (item.qty ? " × " + item.qty.toLocaleString() : ""));
  });
  saveList();
  renderProducts();
  renderTray();
  alert(
    `${added.length} product(s) added to “${listStore.active}”` +
      (added.length ? ":\n" + added.join("\n") : "") +
      (skipped.length ? "\n\nSkipped:\n" + skipped.join("\n") : "")
  );
};

const guestToLogin = () => !Auth.session() && !!(location.href = "login.html?next=catalog.html");
catalog.addEventListener("change", (e) => {
  const c = e.target.closest(".cmp");
  if (!c) return;
  if (guestToLogin()) return;
  if (c.checked && compareSet.size >= 3) {
    c.checked = false;
    alert("You can compare up to 3 nodes.");
    return;
  }
  c.checked ? compareSet.add(c.dataset.node) : compareSet.delete(c.dataset.node);
  renderTray();
});
catalog.addEventListener("click", (e) => {
  const add = e.target.closest(".add-list");
  if (add) {
    if (guestToLogin()) return;
    const node = add.dataset.node;
    rfqList = rfqList.some((x) => x.node === node)
      ? rfqList.filter((x) => x.node !== node)
      : [...rfqList, { node }];
    saveList();
    renderProducts();
    renderTray();
    return;
  }
  const b = e.target.closest(".rfq");
  if (b) {
    openRFQ([{ node: b.dataset.node }]);
    return;
  }
  if (e.target.closest(".compare-tick")) return;
  const card = e.target.closest(".node-card");
  if (card) openDetails(card.querySelector(".cmp").dataset.node);
});
