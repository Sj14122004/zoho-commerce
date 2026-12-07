/* JollyRx quick RFQ popup – self-contained, no dependencies.
 *
 * Used in two places:
 *  1. This storefront (catalog.html) for visitors who are not logged in.
 *  2. Zoho Commerce: paste zoho/commerce/custom-code.html into the site's custom code.
 *     There it also hides retail prices and "Add to Cart"/"Buy Now" buttons and adds a
 *     "Request Quote (RFQ)" button to every product whose name or SKU holds a Node ID.
 *
 * It captures Buyer Name, Email and Target Quantity, and POSTs them to the JollyRx Worker
 * (/rfq/quick), which logs the inquiry into the Plant Vault (and Zoho Creator) mapped to the Node ID.
 *
 * Config (set before this script loads):
 *   window.JOLLYRX_API     – Worker URL, e.g. https://jollyrx-api.<you>.workers.dev  (required)
 *   window.JOLLYRX_AUTOTAG – true on Zoho Commerce: scan the page and replace prices / cart buttons
 */
(function () {
  "use strict";
  const API = String(window.JOLLYRX_API || "").replace(/\/$/, "");
  const NODE_RE = /NODE-[A-Z]{2}-\d{2}/;
  let catalog = null;          // live masked catalog from the vault: [{ node, molecule, form, cert, moq }]

  const css = `
  .jrx-overlay{position:fixed;inset:0;background:rgba(11,42,70,.55);display:none;align-items:center;justify-content:center;z-index:99999;padding:16px;overflow:auto}
  .jrx-overlay.open{display:flex}
  .jrx-modal{background:#fff;border-radius:12px;max-width:420px;width:100%;max-height:calc(100vh - 32px);overflow:auto;padding:24px;font:15px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1b2a3d;box-shadow:0 20px 50px rgba(0,0,0,.25)}
  .jrx-modal h3{margin:0 0 4px;font-size:20px}
  .jrx-modal .jrx-sub{margin:0 0 16px;color:#5f7586;font-size:14px}
  .jrx-modal label{display:block;margin:0 0 12px;font-size:13px;color:#5f7586}
  .jrx-modal input{display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:10px 12px;border:1px solid #cfdbe6;border-radius:8px;font:inherit;color:#1b2a3d}
  .jrx-cap{display:flex;gap:8px;align-items:center;margin-top:4px}
  .jrx-cap span svg{display:block;border-radius:8px}
  .jrx-cap button{border:0;background:#eef3f6;border-radius:8px;padding:10px 12px;cursor:pointer;font-size:16px}
  .jrx-actions{display:flex;gap:8px;justify-content:flex-end;margin-top:8px}
  .jrx-btn{border:0;border-radius:8px;padding:10px 18px;font:600 14px system-ui,sans-serif;cursor:pointer}
  .jrx-primary{background:#0b3a5e;color:#fff}
  .jrx-ghost{background:#eef3f6;color:#0b3a5e}
  .jrx-msg{min-height:20px;margin:10px 0 0;font-size:14px}
  .jrx-rfq-btn{display:inline-block;margin-top:8px;border:0;border-radius:8px;padding:10px 18px;background:#0b3a5e;color:#fff;font:600 14px system-ui,sans-serif;cursor:pointer}
  .jrx-hidden{display:none!important}`;

  function el(html) { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstChild; }
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  async function call(path, body) {
    const res = await fetch(API + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Request failed (" + res.status + ")");
    return data;
  }
  async function loadCatalog() {
    if (!catalog) catalog = (await call("/catalog")).catalog || [];
    return catalog;
  }

  let overlay, form, msg, capBox, capToken = "", current = null;
  function build() {
    if (overlay) return;
    document.head.appendChild(el(`<style>${css}</style>`));
    overlay = el(`<div class="jrx-overlay" role="dialog" aria-modal="true" aria-labelledby="jrxTitle">
      <form class="jrx-modal" novalidate>
        <h3 id="jrxTitle">Request a quote</h3>
        <p class="jrx-sub"></p>
        <label>Buyer name<input name="buyer_name" required maxlength="100" autocomplete="name"></label>
        <label>Email<input name="email" type="email" required maxlength="200" autocomplete="email"></label>
        <label>Phone (optional)<input name="phone" type="tel" maxlength="20" autocomplete="tel" inputmode="tel" placeholder="+91 98765 43210"></label>
        <label>Target quantity<input name="target_qty" type="number" min="1" step="1" required></label>
        <label>Type the code<div class="jrx-cap"><span></span><button type="button" title="New code" aria-label="New code">&#x21bb;</button></div>
          <input name="captcha_answer" required autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
        <p class="jrx-msg" aria-live="polite"></p>
        <div class="jrx-actions"><button type="button" class="jrx-btn jrx-ghost" data-close>Cancel</button>
          <button type="submit" class="jrx-btn jrx-primary">Submit RFQ</button></div>
      </form></div>`);
    document.body.appendChild(overlay);
    form = overlay.querySelector("form"); msg = overlay.querySelector(".jrx-msg"); capBox = overlay.querySelector(".jrx-cap span");
    overlay.querySelector(".jrx-cap button").onclick = newCaptcha;
    overlay.querySelector("[data-close]").onclick = close;
    overlay.addEventListener("click", e => { if (e.target === overlay) close(); });
    document.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
    form.addEventListener("submit", submit);
  }
  async function newCaptcha() {
    capBox.textContent = "…";
    try { const c = await call("/captcha"); capToken = c.token; capBox.innerHTML = c.svg; }
    catch { capBox.textContent = "Could not load code"; }
    form.captcha_answer.value = "";
  }
  function say(text, ok) { msg.textContent = text; msg.style.color = ok ? "#1c7c82" : "#b3261e"; }
  function close() { overlay && overlay.classList.remove("open"); }

  async function open(node) {
    if (!API) { alert("JollyRx: window.JOLLYRX_API is not set."); return; }
    build();
    form.reset(); say("", true);
    const nodeId = String(node || "").toUpperCase();
    let p = null;
    try { p = (await loadCatalog()).find(x => x.node === nodeId); } catch {}
    current = { node: nodeId, moq: p ? p.moq : null };
    overlay.querySelector(".jrx-sub").textContent = p
      ? `${p.node} · ${p.form} · ${p.cert} · MOQ ${Number(p.moq).toLocaleString()}`
      : nodeId;
    if (p) form.target_qty.value = p.moq;
    overlay.classList.add("open");
    form.buyer_name.focus();
    newCaptcha();
  }

  async function submit(e) {
    e.preventDefault();
    const f = form, qty = Number(f.target_qty.value);
    if (!f.buyer_name.value.trim()) return say("Enter your name.");
    if (!/^\S+@\S+\.\S+$/.test(f.email.value.trim())) return say("Enter a valid email.");
    if (!(qty >= 1)) return say("Enter a target quantity.");
    if (!f.captcha_answer.value.trim()) return say("Type the code shown.");
    say("Submitting…", true);
    try {
      const r = await call("/rfq/quick", {
        masked_node_id: current.node, buyer_name: f.buyer_name.value.trim(), email: f.email.value.trim(),
        phone: f.phone.value.trim(), target_qty: qty, captcha_token: capToken, captcha_answer: f.captcha_answer.value.trim()
      });
      say(r.message || "RFQ submitted.", true);
      setTimeout(close, 3000);
    } catch (err) { say(err.message); newCaptcha(); }
  }

  /* ---- Zoho Commerce: hide prices / cart, add RFQ buttons ---- */
  const CART_RE = /^\s*(add to cart|add to bag|buy now|buy it now|checkout)\s*$/i;
  const PRICE_RE = /^\s*(mrp|price)?\s*[:]?\s*(₹|rs\.?|inr|\$|usd|€|£)\s*[\d,]+(\.\d+)?\s*$/i;
  function autotag(root) {
    // 1) hide "Add to Cart"/"Buy Now" buttons and plain price labels
    root.querySelectorAll("button, a, input[type=submit], input[type=button]").forEach(b => {
      const t = b.value || b.textContent || "";
      if (CART_RE.test(t)) b.classList.add("jrx-hidden");
    });
    root.querySelectorAll("span, div, p, strong, b, del, ins").forEach(n => {
      if (n.children.length === 0 && PRICE_RE.test(n.textContent)) n.classList.add("jrx-hidden");
    });
    // 2) add a "Request Quote (RFQ)" button next to each product that names a Node ID
    root.querySelectorAll("h1, h2, h3, h4, h5, a, span, div, p").forEach(n => {
      if (n.dataset.jrx || n.closest(".jrx-overlay")) return;
      // only an element whose OWN text names the Node ID (not a wrapper around several products)
      const own = [...n.childNodes].filter(c => c.nodeType === 3).map(c => c.textContent).join(" ");
      const m = own.match(NODE_RE);
      if (!m || own.length > 140) return;
      const card = (n.parentElement && n.parentElement.closest("[class*=product], [class*=Product], li, article")) || n.parentElement;
      if (!card || card.querySelector(`.jrx-rfq-btn[data-node="${m[0]}"]`)) return;
      n.dataset.jrx = "1";
      const btn = el(`<button type="button" class="jrx-rfq-btn" data-node="${m[0]}">Request Quote (RFQ)</button>`);
      btn.addEventListener("click", ev => { ev.preventDefault(); ev.stopPropagation(); open(m[0]); });
      n.insertAdjacentElement("afterend", btn);
    });
  }
  function startAutotag() {
    document.head.appendChild(el(`<style>${css}</style>`));
    autotag(document);
    // Zoho Commerce themes render some parts late: re-scan on DOM changes
    let t; new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => autotag(document), 200); })
      .observe(document.body, { childList: true, subtree: true });
  }

  window.JollyRFQ = { open, autotag: startAutotag };
  if (window.JOLLYRX_AUTOTAG) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startAutotag); else startAutotag();
  }
})();
