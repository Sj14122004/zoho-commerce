const navMenu = document.getElementById("menu");
const authLink = document.getElementById("authLink");
const PORTAL_LINKS = [
  ["products", "Products"],
  ["orders", "Orders"],
  ["track", "Track"],
  ["account", "Account"],
  ["settings", "Settings"],
  ["contact", "Contact admin"]
];

function renderAuth() {
  const s = Auth.session();
  document.documentElement.classList.toggle("logged-in", !!s);
  authLink.textContent = s ? "Log out" : "Log in";
  authLink.href = s ? "#" : "login.html";
  if (s)
    navMenu.innerHTML = PORTAL_LINKS.map(
      ([v, t]) => `<li><a href="#${v}" data-nav="${v}">${t}</a></li>`
    ).join("");
  document.getElementById("welcome").textContent = s
    ? "Welcome, " + Auth.displayName(s) + ". Compare nodes, build an RFQ list, or request a quote."
    : "";
}
authLink.addEventListener("click", (e) => {
  if (Auth.session()) {
    e.preventDefault();
    Auth.logout();
    location.href = "index.html";
  }
});

const overlay = document.getElementById("overlay");
const form = document.getElementById("rfqForm");
const msg = document.getElementById("msg");
const itemsBox = document.getElementById("rfqItems");
const cap = mountCaptcha(document.getElementById("captcha"), { lazy: true });
TARGET_MARKETS.forEach((m) => document.getElementById("marketSel").add(new Option(m, m)));
document.getElementById("docChecks").innerHTML = DOC_TYPES.map(
  (d) => `<label class="check"><input type="checkbox" name="docs" value="${d}"> ${d}</label>`
).join("");
document.getElementById("deliveryBy").min = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
let popupItems = [];

function itemRow(it) {
  const f = findNode(it.node);
  return (
    `<div class="rfq-item" data-node="${f.node}">
    <div><b>${f.node}</b><small>${escHTML(f.molecule)} · ${escHTML(f.form)} ·` +
    ` ${escHTML(f.cert)}</small></div>
    <label class="qty-label">Quantity (${f.unit})
      <input type="number" class="qty" min="1" step="1" value="${it.qty || f.moqQty}" required>
      <span class="moq-hint">Minimum: ${f.moqQty.toLocaleString()} ${f.unit}</span>
    </label>
    ${
      popupItems.length > 1
        ? `<button type="button" class="link-btn remove-item"` + ` title="Remove">✕</button>`
        : ""
    }
  </div>`
  );
}
function renderItems() {
  itemsBox.innerHTML = popupItems.map(itemRow).join("");
  itemsBox
    .querySelectorAll(".qty")
    .forEach((q) => q.dispatchEvent(new Event("input", { bubbles: true })));
  document.getElementById("rfqSubmit").textContent =
    popupItems.length > 1 ? `Submit ${popupItems.length} RFQs` : "Submit RFQ";
}
itemsBox.addEventListener("click", (e) => {
  const r = e.target.closest(".remove-item");
  if (!r) return;
  const node = r.closest(".rfq-item").dataset.node;
  popupItems = popupItems.filter((x) => x.node !== node);
  renderItems();
});
itemsBox.addEventListener("input", (e) => {
  const inp = e.target.closest(".qty");
  if (!inp) return;
  const f = findNode(inp.closest(".rfq-item").dataset.node),
    hint = inp.nextElementSibling;
  const low = Number(inp.value) < f.moqQty;
  hint.textContent = low
    ? `Below MOQ (${f.moqQty.toLocaleString()} ${f.unit}) – tick the exception box below`
    : `Minimum: ${f.moqQty.toLocaleString()} ${f.unit}`;
  hint.classList.toggle("warn", low);
  syncBelowMoq();
});
function syncBelowMoq() {
  const any = [...itemsBox.querySelectorAll(".rfq-item")].some(
    (r) => Number(r.querySelector(".qty").value) < findNode(r.dataset.node).moqQty
  );
  document.getElementById("belowMoqWrap").hidden = !any;
}

const PENDING_KEY = "rfq_pending";
function resumePendingRFQ() {
  const raw = sessionStorage.getItem(PENDING_KEY);
  if (!raw || !Auth.session()) return;
  sessionStorage.removeItem(PENDING_KEY);
  try {
    const items = JSON.parse(raw).filter((x) => x && findNode(x.node));
    if (items.length) openRFQ(items);
  } catch {}
}

function goLogin(items) {
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(items));
  location.href = "login.html?next=catalog.html";
}
async function loggedIn() {
  if (!Auth.session()) return false;
  if (DEMO) return true;
  try {
    await Auth.account();
  } catch {
    if (Auth.session() && Auth.session().token === "demo") Auth.logout();
  }
  return !!Auth.session();
}

async function openRFQ(items) {
  if (!(await loggedIn())) return goLogin(items);
  const s = Auth.session();
  if (location.hash && location.hash !== "#products") location.hash = "products";
  popupItems = items.map((x) => ({ node: x.node, qty: x.qty }));
  form.reset();
  renderItems();
  msg.textContent = "";
  form.elements.buyer_name.value = Auth.displayName(s);
  document.getElementById("buyerEmail").textContent = s.user.email;
  cap.reset();
  overlay.classList.add("open");
}
document.getElementById("cancel").onclick = () => overlay.classList.remove("open");
overlay.addEventListener("click", (e) => {
  if (e.target === overlay) overlay.classList.remove("open");
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const items = [...itemsBox.querySelectorAll(".rfq-item")].map((r) => ({
    masked_node_id: r.dataset.node,
    target_qty: Number(r.querySelector(".qty").value)
  }));
  const payload = {
    buyer_name: form.elements.buyer_name.value.trim(),
    items,
    market: form.elements.market.value,
    delivery_by: form.elements.delivery_by.value,
    docs: [...form.querySelectorAll('input[name="docs"]:checked')].map((c) => c.value),
    notes: form.elements.notes.value.trim(),
    below_moq_ok: form.elements.below_moq_ok.checked
  };
  msg.style.color = "#5f7586";
  msg.textContent = "Submitting…";
  try {
    const low = items.find((it) => it.target_qty < findNode(it.masked_node_id).moqQty);
    if (low && !payload.below_moq_ok)
      throw new Error(
        `${low.masked_node_id}: quantity is below the minimum order. Tick “Request below MOQ”` +
          ` to ask for an exception.`
      );
    const res = await Auth.submitRFQ(payload, cap.payload());
    const ids = res.ids || [res.id];
    rfqList = rfqList.filter((x) => !items.some((it) => it.masked_node_id === x.node));
    saveList();
    renderProducts();
    renderTray();
    msg.style.color = "#1c7c82";
    msg.textContent =
      `${ids.length > 1 ? ids.length + " RFQs" : "RFQ " + ids[0]} submitted.` +
      ` Track ${ids.length > 1 ? "them" : "it"} under Orders.`;
    setTimeout(() => overlay.classList.remove("open"), 2400);
  } catch (err) {
    msg.style.color = "#b3261e";
    msg.textContent = err.message;
    renderAuth();
    cap.reset();
    if (!Auth.session())
      setTimeout(() => (location.href = "login.html?next=catalog.html"), 1200);
  }
});

renderAuth();
renderProducts();
renderTray();
resumePendingRFQ();
