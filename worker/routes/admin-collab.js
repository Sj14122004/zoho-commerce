import { sendMail } from "../lib/mail.js";
import { escapeHtml, str } from "../lib/util.js";
import { milestoneDue } from "../lib/workflow.js";
import { findOrder } from "./admin.js";

export async function adminMessage({ key, id, text }, admin, env) {
  text = str(text, 1000);
  if (text.length < 2) return [{ error: "Write a message first." }, 400];
  const { o, save } = await findOrder(key, String(id || ""), env);
  if (!o) return [{ error: "Request not found." }, 404];
  (o.thread = o.thread || []).push({
    from: "admin",
    name: "JollyRx team",
    by: admin,
    text,
    at: new Date().toISOString()
  });
  o.thread = o.thread.slice(-200);
  await save();
  try {
    await sendMail(env, {
      to: o.createdBy,
      subject: `New message on ${o.id}`,
      html: `<p>The JollyRx team wrote about <b>${escapeHtml(o.id)}</b>:</p>
        <p style="white-space:pre-wrap">${escapeHtml(text)}</p>
        <p>Log in and open it under Track to reply.</p>`
    });
  } catch {}
  return [{ message: "Reply sent.", order: { ...o, kind: o.kind || "rfq" } }, 200];
}

export async function adminProof({ key, id, url, note }, admin, env) {
  url = str(url, 500);
  note = str(note, 500);
  if (!/^https:\/\//.test(url)) return [{ error: "Paste a https:// link to the proof." }, 400];
  const { o, save } = await findOrder(key, String(id || ""), env);
  if (!o) return [{ error: "Request not found." }, 404];
  if (!["Artwork received", "Changes requested"].includes(o.artworkStatus))
    return [{ error: "No artwork is waiting for a proof." }, 400];
  o.artwork.push({
    type: "proof",
    version: o.artwork.filter((a) => a.type === "proof").length + 1,
    url,
    note,
    by: "JollyRx team",
    at: new Date().toISOString()
  });
  o.artworkStatus = "Proof sent";
  await save();
  try {
    await sendMail(env, {
      to: o.createdBy,
      subject: `${o.id}: print proof ready for approval`,
      html: `<p>The print proof for <b>${escapeHtml(o.id)}</b> is ready.
        Log in and open it under Track to approve it or ask for changes.</p>
        ${note ? `<p>${escapeHtml(note)}</p>` : ""}`
    });
  } catch {}
  return [{ message: "Proof sent to the buyer.", order: { ...o, kind: o.kind || "rfq" } }, 200];
}

export async function adminMilestone({ key, id, index, status, invoice_url }, admin, env) {
  const { o, save } = await findOrder(key, String(id || ""), env);
  const m = o && o.po && (o.po.milestones || [])[Number(index)];
  if (!m) return [{ error: "Milestone not found." }, 404];
  if (!["pending", "invoiced", "paid"].includes(status)) return [{ error: "Invalid status." }, 400];
  if (status !== "pending" && !milestoneDue(o, m))
    return [{ error: `This milestone falls due at “${m.trigger}”.` }, 400];
  if (status === "invoiced") {
    const url = str(invoice_url, 500);
    if (url && !/^https:\/\//.test(url))
      return [{ error: "The invoice link must start with https://" }, 400];
    m.invoiceUrl = url;
    m.invoicedAt = new Date().toISOString();
  }
  if (status === "paid") m.paidAt = new Date().toISOString();
  m.status = status;
  await save();
  if (status !== "pending") {
    try {
      const e = escapeHtml;
      const paid = status === "paid";
      const amount = `${e(o.po.currency)} ${m.amount.toLocaleString("en-US")}`;
      const invoice =
        m.invoiceUrl && status === "invoiced"
          ? `<p><a href="${e(m.invoiceUrl)}">Open invoice</a></p>`
          : "";
      await sendMail(env, {
        to: o.createdBy,
        subject: `${o.id}: ${m.label} – ${paid ? "payment received" : "invoice raised"}`,
        html: `<p>${paid ? "We received your payment" : "An invoice was raised"}
          for <b>${e(m.label)}</b> (${m.pct}% – ${amount})
          on order ${e(o.id)} / PO ${e(o.po.number)}.</p>
          ${invoice}`
      });
    } catch {}
  }
  return [{ message: `${m.label}: ${status}.`, order: { ...o, kind: o.kind || "rfq" } }, 200];
}
