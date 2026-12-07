import { listKeys } from "../lib/admin-auth.js";
import { FLOWS, PRODUCTION } from "../lib/constants.js";
import { sendMail } from "../lib/mail.js";
import { getCompany, getUser, saveCompany } from "../lib/store.js";
import { escapeHtml, str } from "../lib/util.js";

export async function adminBuyers(_b, admin, env) {
  const buyers = [],
    companies = {};
  for (const k of await listKeys(env, "user:")) {
    const u = JSON.parse((await env.USERS.get(k)) || "null");
    if (!u) continue;
    if (u.companyId && !(u.companyId in companies))
      companies[u.companyId] = await getCompany(u.companyId, env);
    const c = companies[u.companyId];
    buyers.push({
      name: u.name,
      email: u.email,
      phone: u.phone || "",
      company: c ? c.name : u.company || "",
      companyId: u.companyId || "",
      role: u.role || "owner",
      status: u.status,
      createdAt: u.createdAt || null,
      approvalLimit: c ? c.limit || 0 : 0,
      team: c ? c.members.length : 1
    });
  }
  buyers.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return [{ buyers }, 200];
}

export async function adminBuyerStatus({ email, status }, admin, env) {
  email = str(email, 120).toLowerCase();
  if (!["approved", "rejected"].includes(status)) return [{ error: "Invalid status." }, 400];
  const u = await getUser(email, env);
  if (!u) return [{ error: "Buyer not found." }, 404];
  const was = u.status;
  u.status = status;
  u.statusBy = admin;
  u.statusAt = new Date().toISOString();
  await env.USERS.put("user:" + email, JSON.stringify(u));
  if (was !== status) {
    try {
      await sendMail(
        env,
        status === "approved"
          ? {
              to: email,
              subject: "Your JollyRx account is approved",
              html: `<p>Hi ${escapeHtml(u.name)},</p>
                <p>Your buyer account has been approved.
                You can now log in and request quotes.</p>`
            }
          : {
              to: email,
              subject: "Your JollyRx account",
              html: `<p>Hi ${escapeHtml(u.name)},</p>
                <p>Your buyer account is not active.
                Reply to this email if you think this is a mistake.</p>`
            }
      );
    } catch {}
  }
  return [{ message: `${email} is now ${status}.` }, 200];
}

export async function adminBuyerDelete({ email }, admin, env) {
  email = str(email, 120).toLowerCase();
  const u = await getUser(email, env);
  if (!u) return [{ error: "Buyer not found." }, 404];
  const c = await getCompany(u.companyId, env);
  let ordersGone = false;
  if (c) {
    c.members = (c.members || []).filter((m) => m !== email);
    if (!c.members.length) {
      await env.USERS.delete("company:" + c.id);
      await env.USERS.delete("rfqs:" + c.id);
      ordersGone = true;
    } else {
      if (c.owner === email) c.owner = c.members[0];
      await saveCompany(c, env);
    }
  }
  await env.USERS.delete("rfqs:" + email);
  await env.USERS.delete("invite:" + email);
  await env.USERS.delete("user:" + email);
  return [
    {
      message:
        `${email} was deleted` +
        (ordersGone ? " along with their company's requests." : ".") +
        " They must register again to use JollyRx."
    },
    200
  ];
}

export async function adminRequestDelete({ key, id }, admin, env) {
  const { orders, o } = await findOrder(key, String(id || ""), env);
  if (!o) return [{ error: "Request not found." }, 404];
  await env.USERS.put("rfqs:" + str(key, 80), JSON.stringify(orders.filter((x) => x !== o)));
  return [{ message: `${o.id} was deleted.` }, 200];
}

export async function adminRequests(_b, admin, env) {
  const out = [];
  for (const k of await listKeys(env, "rfqs:")) {
    const key = k.slice(5),
      orders = JSON.parse((await env.USERS.get(k)) || "[]");
    const c = key.startsWith("co_") ? await getCompany(key, env) : null;
    orders.forEach((o) => out.push({ ...o, kind: o.kind || "rfq", key, company: c ? c.name : "" }));
  }
  out.sort((a, b) => String(b.created).localeCompare(String(a.created)));
  return [{ requests: out }, 200];
}

export async function findOrder(key, id, env) {
  key = str(key, 80);
  const orders = JSON.parse((await env.USERS.get("rfqs:" + key)) || "[]");
  return {
    orders,
    o: orders.find((x) => x.id === id),
    save: () => env.USERS.put("rfqs:" + key, JSON.stringify(orders.slice(0, 300)))
  };
}

export async function adminRequestUpdate(body, admin, env) {
  const { orders, o, save } = await findOrder(body.key, String(body.id || ""), env);
  if (!o) return [{ error: "Request not found." }, 404];
  const err = applyAdminUpdate(
    o,
    (k) => (body[k] == null ? null : String(body[k])),
    new Date().toISOString(),
    admin
  );
  if (err) return [{ error: err }, 400];
  await save();
  try {
    await notifyBuyer(o, env);
  } catch {}
  return [
    {
      message: `${o.id} is now ${o.status}. The buyer has been emailed.`,
      order: { ...o, kind: o.kind || "rfq" }
    },
    200
  ];
}

export async function adminRequestNote({ key, id, note }, admin, env) {
  note = str(note, 2000);
  if (!note) return [{ error: "Write a note first." }, 400];
  const { o, save } = await findOrder(key, String(id || ""), env);
  if (!o) return [{ error: "Request not found." }, 404];
  (o.adminNotes = o.adminNotes || []).push({ note, by: admin, at: new Date().toISOString() });
  await save();
  return [{ message: "Note added.", order: { ...o, kind: o.kind || "rfq" } }, 200];
}

export async function adminMessages(_b, admin, env) {
  return [{ messages: JSON.parse((await env.USERS.get("msgs")) || "[]") }, 200];
}

export async function adminMessageDone({ id, done }, admin, env) {
  const msgs = JSON.parse((await env.USERS.get("msgs")) || "[]");
  const m = msgs.find((x) => x.id === id);
  if (!m) return [{ error: "Message not found." }, 404];
  m.done = done !== false;
  m.doneBy = admin;
  m.doneAt = new Date().toISOString();
  await env.USERS.put("msgs", JSON.stringify(msgs));
  return [{ message: m.done ? "Marked as done." : "Reopened." }, 200];
}

export function applyAdminUpdate(o, q, now, actor) {
  const kind = o.kind || "rfq";
  const status = String(q("status") || ""),
    note = str(q("note"), 500);
  if (!FLOWS[kind].includes(status)) return "Please choose a valid status.";
  if (kind === "rfq" && status === "Quoted") {
    const price = Number(q("price"));
    if (!(price > 0)) return "Enter a unit price to send a quote.";
    if (o.quote) (o.quotes = o.quotes || []).push(o.quote);
    o.quote = {
      version: (o.quote ? o.quote.version || 1 : 0) + 1,
      price,
      currency: ["INR", "USD", "EUR"].includes(q("currency")) ? q("currency") : "USD",
      leadTime: str(q("lead_time"), 60),
      validUntil: /^\d{4}-\d{2}-\d{2}$/.test(q("valid_until") || "") ? q("valid_until") : "",
      incoterm: ["FOB", "CIF", "EXW", "DAP"].includes(q("incoterm")) ? q("incoterm") : "FOB",
      at: now
    };
  }
  if (kind === "rfq" && PRODUCTION.includes(status) && str(q("batch_no"), 40)) {
    (o.batches = o.batches || []).push({
      no: str(q("batch_no"), 40),
      qty: Number(q("batch_qty")) || 0,
      stage: status,
      coa: /^https:\/\//.test(q("coa_url") || "") ? str(q("coa_url"), 500) : "",
      at: now
    });
  }
  if (kind === "rfq" && q("vault") !== null) {
    o.vault = String(q("vault"))
      .split("\n")
      .map((l) => l.split("|").map((x) => x.trim()))
      .filter((p) => p[0] && /^https:\/\//.test(p[1] || ""))
      .slice(0, 20)
      .map(([name, url, expiry]) => ({
        name: name.slice(0, 80),
        url: url.slice(0, 500),
        expiry: /^\d{4}-\d{2}-\d{2}$/.test(expiry || "") ? expiry : ""
      }));
  }
  o.status = status;
  o.history.push({ status, at: now, note, ...(actor ? { by: actor } : {}) });
  return null;
}

export async function notifyBuyer(o, env) {
  const e = escapeHtml,
    to = o.createdBy || o.email;
  if (!to) return;
  const last = o.history.at(-1);
  const node = o.node ? ` (${e(o.node)})` : "";
  const q = o.quote;
  const quote =
    o.status === "Quoted" && q
      ? `<p><b>Quote v${q.version}:</b> ${e(q.currency)} ${e(q.price)} per unit,
          ${e(q.incoterm)}, lead time ${e(q.leadTime || "—")},
          valid until ${e(q.validUntil || "—")}.
          Log in to accept, negotiate or decline.</p>`
      : "";
  await sendMail(env, {
    to,
    subject: `Your ${o.id} is now: ${o.status}`,
    html: `<p>Your request <b>${e(o.id)}</b>${node} is now <b>${e(o.status)}</b>.</p>
      ${quote}
      ${last && last.note ? `<p><b>Note from JollyRx:</b> ${e(last.note)}</p>` : ""}
      <p>Track it under “Track” after logging in.</p>`
  });
}
