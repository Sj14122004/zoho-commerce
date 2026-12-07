import { publicOrder } from "../lib/admin-auth.js";
import { PAY_TERMS } from "../lib/constants.js";
import { sendMail } from "../lib/mail.js";
import { statusLink } from "../lib/notify.js";
import {
  getCompany,
  getUser,
  loadOrders,
  quoteExpired,
  quoteValue,
  saveOrders
} from "../lib/store.js";
import { escapeHtml, str } from "../lib/util.js";
import { syncVaultRfq } from "../lib/vault.js";
import { milestonePlan } from "../lib/workflow.js";

export async function respondQuote(body, me, env, request) {
  const { id, decision } = body;
  const orders = await loadOrders(me, env);
  const o = orders.find((x) => x.id === id);
  if (!o || (o.kind || "rfq") !== "rfq") return [{ error: "RFQ not found." }, 404];
  const now = new Date().toISOString(),
    push = (status, note) => {
      o.status = status;
      o.history.push({ status, at: now, note });
    };
  const c = await getCompany(me.companyId, env);
  let adminNote = "";

  if (decision === "counter") {
    if (o.status !== "Quoted")
      return [{ error: "You can only negotiate a quote that is open." }, 400];
    const price = Number(body.target_price);
    if (!(price > 0)) return [{ error: "Enter your target unit price." }, 400];
    (o.counters = o.counters || []).push({
      price,
      leadTime: str(body.lead_time, 60),
      message: str(body.message, 300),
      at: now,
      by: me.name
    });
    const lead = body.lead_time ? ", " + str(body.lead_time, 60) : "";
    push("Negotiating", `Counter-offer: ${o.quote.currency} ${price}/unit${lead}`);
    adminNote = `sent a counter-offer of ${o.quote.currency} ${price}/unit`;
  } else if (decision === "accept") {
    if (o.status !== "Quoted") return [{ error: "Only an open quote can be accepted." }, 400];
    if (quoteExpired(o))
      return [{ error: "This quote has expired. Ask for a revised quote." }, 400];
    if (body.nda !== true) return [{ error: "Please accept the NDA to continue." }, 400];
    o.ndaAcceptedAt = now;
    const value = quoteValue(o);
    if ((me.role || "owner") === "buyer" && c && c.limit > 0 && value > c.limit) {
      o.approval = { requestedBy: me.name, email: me.email, value, at: now };
      const worth = `${o.quote.currency} ${value.toLocaleString("en-US")}`;
      push(
        "Awaiting approval",
        `Value ${worth} is above your company's limit – sent for approval.`
      );
      for (const em of c.members) {
        const u = await getUser(em, env);
        if (u && ["owner", "approver"].includes(u.role)) {
          try {
            await sendMail(env, {
              to: em,
              subject: `Approval needed: ${o.id}`,
              html: `<p>${escapeHtml(me.name)} wants to accept quote ${escapeHtml(o.id)}
                worth ${escapeHtml(worth)}.
                Log in to JollyRx and open it under Track to approve.</p>`
            });
          } catch {}
        }
      }
    } else {
      o.acceptedBy = me.name;
      push("Accepted", "Quote accepted by " + me.name + ". NDA accepted.");
      adminNote = "accepted the quote (NDA accepted) – share plant details and expect a PO";
    }
  } else if (decision === "approve" || decision === "reject-approval") {
    if (o.status !== "Awaiting approval") return [{ error: "Nothing to approve." }, 400];
    if (!["owner", "approver"].includes(me.role || "owner"))
      return [{ error: "Only an approver or the account owner can do this." }, 403];
    if (decision === "approve") {
      o.acceptedBy = o.approval.requestedBy;
      push("Accepted", "Approved by " + me.name + ". NDA accepted.");
      adminNote = "accepted the quote after internal approval";
    } else
      push(
        "Quoted",
        "Approval rejected by " + me.name + (body.reason ? ": " + str(body.reason, 200) : "")
      );
  } else if (decision === "decline") {
    if (!["Quoted", "Negotiating"].includes(o.status))
      return [{ error: "Only an open quote can be declined." }, 400];
    push("Declined", str(body.reason, 300));
    adminNote = "declined the quote";
  } else return [{ error: "Invalid decision." }, 400];

  await saveOrders(me, orders, env);
  await syncVaultRfq(o, env);
  if (adminNote) {
    try {
      const who = o.createdBy || me.email;
      const link = await statusLink(new URL(request.url).origin, who, o.id, env);
      const e = escapeHtml;
      const lastNote = o.history.at(-1).note;
      await sendMail(env, {
        to: env.ADMIN_EMAIL,
        reply_to: me.email,
        subject: `${o.id}: ${me.name} ${adminNote.split(" (")[0].split(" –")[0]}`,
        html: `<p><b>${e(me.name)}</b> (${e(me.email)}) ${e(adminNote)}
            for ${e(o.id)} (${e(o.node)}, ${e(o.qty)} units).</p>
          ${lastNote ? `<p>${e(lastNote)}</p>` : ""}
          <p><a href="${link}">Open this RFQ</a></p>`
      });
    } catch {}
  }
  return [
    {
      message: {
        Negotiating: "Counter-offer sent. You'll be emailed when the revised quote arrives.",
        "Awaiting approval":
          "Sent to your company's approver – the quote is above your approval limit.",
        Accepted: "Quote accepted. Next step: create a purchase order.",
        Declined: "Quote declined.",
        Quoted: "Approval rejected – the quote is open again."
      }[o.status],
      order: publicOrder(o)
    },
    200
  ];
}

export async function createPO({ id, number, terms, address, billing, plan }, me, env, request) {
  const orders = await loadOrders(me, env);
  const o = orders.find((x) => x.id === id);
  if (!o || o.status !== "Accepted")
    return [{ error: "A purchase order can only be raised on an accepted quote." }, 400];
  number = str(number, 40);
  address = str(address, 300);
  if (!number) return [{ error: "Enter your PO number." }, 400];
  if (!PAY_TERMS.includes(terms)) return [{ error: "Choose payment terms." }, 400];
  if (address.length < 10) return [{ error: "Enter the full delivery address." }, 400];
  const now = new Date().toISOString();
  o.po = {
    number,
    terms,
    address,
    billing: str(billing, 120),
    at: now,
    by: me.name,
    value: quoteValue(o),
    currency: o.quote.currency,
    milestones: milestonePlan(plan === "30-40-30" ? plan : "standard", terms, quoteValue(o))
  };
  o.status = "PO issued";
  o.history.push({ status: "PO issued", at: now, note: `PO ${number} · ${terms}` });
  await saveOrders(me, orders, env);
  try {
    const who = o.createdBy || me.email;
    const link = await statusLink(new URL(request.url).origin, who, o.id, env);
    const e = escapeHtml;
    const value = quoteValue(o).toLocaleString("en-US");
    await sendMail(env, {
      to: env.ADMIN_EMAIL,
      reply_to: me.email,
      subject: `Purchase order ${number} for ${o.id}`,
      html: `<h2>Purchase order received</h2>
        <p><b>${e(o.id)}</b> – ${e(o.node)}, ${e(o.qty)} units</p>
        <p><b>PO:</b> ${e(number)}<br>
          <b>Value:</b> ${e(o.quote.currency)} ${value}<br>
          <b>Terms:</b> ${e(terms)}<br>
          <b>Ship to:</b> ${e(address)}<br>
          <b>Bill to:</b> ${e(o.po.billing || "—")}</p>
        <p><a href="${link}">Update production status</a></p>`
    });
  } catch {}
  return [
    { message: `PO ${number} sent. Production updates will appear here.`, order: publicOrder(o) },
    200
  ];
}
