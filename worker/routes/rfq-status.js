import { FLOWS } from "../lib/constants.js";
import { rfqSig } from "../lib/notify.js";
import { getUser, loadOrders, saveOrders } from "../lib/store.js";
import { BUTTON_STYLE, escapeHtml, timingSafeEqual } from "../lib/util.js";
import { syncVaultRfq } from "../lib/vault.js";
import { applyAdminUpdate, notifyBuyer } from "./admin.js";

const e = escapeHtml;
const FIELD = "padding:8px;width:100%;box-sizing:border-box";
const BOX = "border:1px solid #dde5ea;border-radius:8px;padding:10px 14px";
const COUNTER_BOX = "background:#fff3dc;padding:10px;border-radius:8px";
const RED = "color:#b3261e";

const page = (title, body) =>
  new Response(
    `<!DOCTYPE html><meta charset="utf-8">
     <meta name="viewport" content="width=device-width,initial-scale=1">
     <body style="font-family:system-ui;max-width:560px;margin:50px auto;
       padding:0 20px;color:#14304a">
     <h2>${title}</h2>${body}</body>`,
    { headers: { "Content-Type": "text/html; charset=utf-8" } }
  );

const input = (name, attrs = "") => `<input name="${name}" ${attrs} style="${FIELD}">`;

const select = (name, options, style) =>
  `<select name="${name}" style="${style}">` +
  options.map((x) => `<option>${x}</option>`).join("") +
  "</select>";

function summary(o, email) {
  const below = o.belowMoq
    ? ` <b style='${RED}'>(below MOQ – buyer asked for an exception)</b>`
    : "";
  const node = o.node ? `<b>Node:</b> ${e(o.node)}<br>` : "";
  const qty = o.qty ? `<b>Quantity:</b> ${e(o.qty)}${below}<br>` : "";
  return `<p><b>Buyer:</b> ${e(o.buyer_name)} (${e(email)})<br>${node}${qty}
    <b>Current status:</b> ${e(o.status)}</p>`;
}

function details(o) {
  if (!o.details) return "";
  const months = (v) => v.map((m) => `${e(m.month)}: ${e(m.qty)}`).join(" · ");
  const rows = Object.entries(o.details)
    .filter(([, v]) => v)
    .map(([k, v]) => `<b>${e(k)}:</b> ${Array.isArray(v) ? months(v) : e(v)}`);
  return `<p>${rows.join("<br>")}</p>`;
}

function rfqInfo(o, kind) {
  if (kind !== "rfq") return "";
  const docs = (o.docs || []).join(", ") || "—";
  return `<p><b>Market:</b> ${e(o.market || "—")} ·
    <b>Delivery by:</b> ${e(o.deliveryBy || "—")} ·
    <b>Docs:</b> ${e(docs)}</p>`;
}

function quoteInfo(o) {
  if (!o.quote) return "";
  const q = o.quote;
  return `<p><b>Current quote v${q.version || 1}:</b>
    ${e(q.currency)} ${e(q.price)}/unit, ${e(q.leadTime)}</p>`;
}

function counterInfo(o) {
  const last = (o.counters || []).at(-1);
  if (!last) return "";
  const currency = e(o.quote ? o.quote.currency : "");
  const lead = last.leadTime ? ", lead time " + e(last.leadTime) : "";
  const msg = last.message ? "<br>“" + e(last.message) + "”" : "";
  return `<p style="${COUNTER_BOX}"><b>Buyer counter-offer:</b>
    ${currency} ${e(last.price)}/unit${lead}${msg}</p>`;
}

function poInfo(o) {
  if (!o.po) return "";
  return `<p><b>PO:</b> ${e(o.po.number)} · ${e(o.po.terms)} ·
    ship to ${e(o.po.address)}</p>`;
}

function rfqFields(o) {
  const vault = (o.vault || [])
    .map((d) => [d.name, d.url, d.expiry].filter(Boolean).join(" | "))
    .join("\n");
  const vaultHint = "GMP certificate | https://workdrive.zoho.com/... | 2027-09-30";
  const currency = select("currency", ["USD", "INR", "EUR"], "padding:8px;margin-top:6px");
  const incoterm = select("incoterm", ["FOB", "CIF", "EXW", "DAP"], "padding:8px");
  return `
      <fieldset style="${BOX}">
        <legend>Quote (when status is Quoted – sending again creates a new version)</legend>
        <p><label>Unit price<br>${input("price", 'type="number" step="0.0001" min="0"')}</label>
           ${currency}</p>
        <p><label>Lead time<br>${input("lead_time", 'placeholder="e.g. 6 weeks"')}</label></p>
        <p><label>Valid until<br>${input("valid_until", 'type="date"')}</label>
           <label>Incoterm ${incoterm}</label></p>
      </fieldset>
      <fieldset style="${BOX};margin-top:10px">
        <legend>Production batch (for production statuses)</legend>
        <p><label>Batch number<br>${input("batch_no")}</label></p>
        <p><label>Batch quantity<br>${input("batch_qty", 'type="number" min="0"')}</label></p>
        <p><label>CoA link (https://…)<br>${input("coa_url")}</label></p>
      </fieldset>
      <p><label>Document vault – one per line:
        <i>Name | https://link | expiry YYYY-MM-DD</i><br>
        <textarea name="vault" rows="3" style="${FIELD}"
          placeholder="${vaultHint}">${e(vault)}</textarea></label></p>`;
}

export async function rfqStatusPage(request, env) {
  let f = null,
    q;
  if (request.method === "POST") {
    f = await request.formData();
    q = (k) => f.get(k);
  } else {
    const sp = new URL(request.url).searchParams;
    q = (k) => sp.get(k);
  }
  const email = String(q("email") || "").toLowerCase(),
    id = String(q("id") || ""),
    sig = String(q("sig") || "");
  if (!email || !id || !timingSafeEqual(sig, await rfqSig(email, id, env)))
    return page("Invalid link", "<p>This link is not valid.</p>");

  const owner = await getUser(email, env);
  if (!owner) return page("Not found", "<p>Buyer not found.</p>");
  const orders = await loadOrders(owner, env);
  const o = orders.find((x) => x.id === id);
  if (!o) return page("Not found", "<p>Request not found.</p>");
  const kind = o.kind || "rfq";

  if (f) {
    const err = applyAdminUpdate(o, q, new Date().toISOString(), "admin (email link)");
    if (err) return page("Cannot update", `<p>${e(err)} Go back and try again.</p>`);
    await saveOrders(owner, orders, env);
    await syncVaultRfq(o, env);
    try {
      await notifyBuyer(o, env);
    } catch {}
    const status = o.status;
    return page(
      "Updated ✓",
      `<p>${e(id)} is now <b>${e(status)}</b>. The buyer has been emailed.</p>`
    );
  }

  const opts = FLOWS[kind]
    .map((st) => `<option${st === o.status ? " selected" : ""}>${st}</option>`)
    .join("");
  return page(
    `Update ${e(id)}`,
    `
    ${summary(o, email)}
    ${details(o)}
    ${rfqInfo(o, kind)}
    ${quoteInfo(o)}
    ${counterInfo(o)}
    ${poInfo(o)}
    <form method="POST">
      <input type="hidden" name="email" value="${e(email)}">
      <input type="hidden" name="id" value="${e(id)}">
      <input type="hidden" name="sig" value="${e(sig)}">
      <p><label>New status<br>
        <select name="status" style="padding:8px;width:100%">${opts}</select></label></p>
      ${kind === "rfq" ? rfqFields(o) : ""}
      <p><label>Note to buyer (optional)<br>
        <textarea name="note" rows="3" style="${FIELD}"></textarea></label></p>
      <button style="${BUTTON_STYLE}">Update</button>
    </form>`
  );
}
