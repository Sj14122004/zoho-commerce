import { b64url, enc, hmacKey } from "./crypto.js";
import { sendMail } from "./mail.js";
import { escapeHtml } from "./util.js";

export const rfqSig = (email, id, env) =>
  hmacKey(env.JWT_SECRET)
    .then((k) => crypto.subtle.sign("HMAC", k, enc.encode("rfqstatus:" + email + ":" + id)))
    .then(b64url);

export async function statusLink(origin, email, id, env) {
  const sig = await rfqSig(email, id, env);
  return `${origin}/rfq-status?email=${encodeURIComponent(email)}&id=${id}&sig=${sig}`;
}

export async function adminLink(o, request, env) {
  return statusLink(new URL(request.url).origin, o.createdBy, o.id, env);
}

export function telLink(phone) {
  const digits = escapeHtml(phone.replace(/[^0-9+]/g, ""));
  return `<a href="tel:${digits}">${escapeHtml(phone)}</a>`;
}

const REQUEST_LABELS = {
  sample: "Sample request",
  audit: "Audit request",
  sourcing: "Sourcing request",
  complaint: "QUALITY COMPLAINT",
  forecast: "Demand forecast"
};

export async function emailAdminRequest(o, me, origin, env) {
  const e = escapeHtml;
  const label = REQUEST_LABELS[o.kind];
  const link = await statusLink(origin, me.email, o.id, env);
  const company = me.company ? " – " + e(me.company) : "";
  const qty = o.qty ? " · " + e(o.qty) + " units" : "";
  const months = (v) =>
    v.map((m) => `${e(m.month)}: ${e(Number(m.qty).toLocaleString("en-US"))}`).join(" · ");
  const details = Object.entries(o.details)
    .filter(([, v]) => v && (!Array.isArray(v) || v.length))
    .map(([k, v]) => `<p><b>${e(k)}:</b> ${Array.isArray(v) ? months(v) : e(v)}</p>`)
    .join("");

  await sendMail(env, {
    to: env.ADMIN_EMAIL,
    reply_to: me.email,
    subject: `${label} ${o.id}${o.node ? " – " + o.node : ""}`,
    html: `<h2>${label}</h2><p><b>ID:</b> ${e(o.id)} · <a href="${link}">Update status</a></p>
      <p><b>Buyer:</b> ${e(me.name)} (${e(me.email)})${company}</p>
      ${o.node ? `<p><b>Node:</b> ${e(o.node)}${qty}</p>` : ""}
      ${details}`
  });
}

export async function emailAdmin(r, origin, env) {
  const e = escapeHtml;
  const link = await statusLink(origin, r.email, r.rfq_id, env);
  const belowMoq = r.below_moq
    ? " <b style='color:#b3261e'>(below MOQ – exception requested)</b>"
    : "";
  const creator = env.CREATOR_URL ? " and Zoho Creator" : "";

  await sendMail(env, {
    to: env.ADMIN_EMAIL,
    reply_to: r.email,
    subject:
      `New RFQ ${r.rfq_id} – ${r.masked_node_id} (${r.target_qty} units)` +
      (r.below_moq ? " – BELOW MOQ" : ""),
    html: `<h2>New RFQ received</h2>
      <p><b>RFQ ID:</b> ${e(r.rfq_id)}</p>
      <p><a href="${link}">Update this RFQ's status</a></p>
      <p><b>Node:</b> ${e(r.masked_node_id)}</p>
      <p><b>Buyer:</b> ${e(r.buyer_name)}</p>
      <p><b>Email:</b> ${e(r.email)}</p>
      ${r.phone ? `<p><b>Phone:</b> ${telLink(r.phone)}</p>` : ""}
      <p><b>Company:</b> ${e(r.company || "—")}</p>
      <p><b>Target quantity:</b> ${e(r.target_qty)}${belowMoq}</p>
      <p><b>Target market:</b> ${e(r.market || "—")} &nbsp;
        <b>Delivery by:</b> ${e(r.delivery_by || "—")}</p>
      <p><b>Documents requested:</b> ${e(r.documents || "—")}</p>
      ${r.notes ? `<p><b>Notes:</b> ${e(r.notes)}</p>` : ""}
      <p>The inquiry has been logged in the Plant Vault${creator},
        mapped to ${e(r.masked_node_id)}.</p>`
  });
}
