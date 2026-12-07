import { publicOrder } from "../lib/admin-auth.js";
import { MARKETS } from "../lib/constants.js";
import { b64url, pbkdf2, signJWT } from "../lib/crypto.js";
import { sendMail } from "../lib/mail.js";
import { emailAdminRequest } from "../lib/notify.js";
import {
  ensureCompany,
  getCompany,
  getUser,
  loadOrders,
  saveCompany,
  saveOrders
} from "../lib/store.js";
import { b64, escapeHtml, newId, str, timingSafeEqual, unb64 } from "../lib/util.js";
import { nodeMoqs } from "../lib/vault.js";
import { COMPLAINT_CATEGORIES, SEVERITIES } from "../lib/workflow.js";

export async function listOrders(_b, me, env) {
  return [{ orders: (await loadOrders(me, env)).map(publicOrder) }, 200];
}

export async function getAccount(_b, me, env) {
  const c = await getCompany(me.companyId, env);
  return [
    {
      account: {
        name: me.name,
        email: me.email,
        company: c ? c.name : me.company || "",
        role: me.role || "owner",
        status: me.status,
        createdAt: me.createdAt || null,
        approvalLimit: c ? c.limit || 0 : 0
      }
    },
    200
  ];
}

export async function updateAccount({ name, company }, me, env) {
  name = str(name, 100);
  if (name.length < 2) return [{ error: "Please enter your full name." }, 400];
  me.name = name;
  me.company = str(company, 120);
  await env.USERS.put("user:" + me.email, JSON.stringify(me));
  const c = await getCompany(me.companyId, env);
  if (c && me.role === "owner" && me.company) {
    c.name = me.company;
    await saveCompany(c, env);
  }
  return [
    {
      message: "Profile saved.",
      token: await signJWT({ email: me.email, name }, env.JWT_SECRET),
      user: { name, email: me.email, role: me.role },
      account: { name, email: me.email, company: me.company }
    },
    200
  ];
}

export async function changePassword({ current, password }, me, env) {
  if (String(password || "").length < 8)
    return [{ error: "New password must be at least 8 characters." }, 400];
  const hash = await pbkdf2(String(current || ""), unb64(me.salt));
  if (!timingSafeEqual(b64(hash), me.hash))
    return [{ error: "Current password is incorrect." }, 400];
  const salt = crypto.getRandomValues(new Uint8Array(16));
  me.salt = b64(salt);
  me.hash = b64(await pbkdf2(password, salt));
  await env.USERS.put("user:" + me.email, JSON.stringify(me));
  try {
    await sendMail(env, {
      to: me.email,
      subject: "Your JollyRx password was changed",
      html: `<p>Hi ${escapeHtml(me.name)},</p>
        <p>Your password was changed from your account settings.
        If this wasn't you, contact the JollyRx admin immediately.</p>`
    });
  } catch {}
  return [{ message: "Password updated." }, 200];
}

export async function contactAdmin({ subject, message, rfq_id }, me, env) {
  subject = str(subject, 120);
  message = str(message, 3000);
  if (!subject || message.length < 5)
    return [{ error: "Please add a subject and a message." }, 400];
  const key = "contact:" + me.email + ":" + Math.floor(Date.now() / 3600000);
  const n = Number((await env.USERS.get(key)) || 0);
  if (n >= 5)
    return [{ error: "You've sent several messages this hour. Please wait a little." }, 429];
  await env.USERS.put(key, String(n + 1), { expirationTtl: 3700 });
  const msgs = JSON.parse((await env.USERS.get("msgs")) || "[]");
  msgs.unshift({
    id:
      "MSG-" +
      b64url(crypto.getRandomValues(new Uint8Array(6)))
        .replace(/[^A-Za-z0-9]/g, "")
        .slice(0, 6)
        .toUpperCase(),
    name: me.name,
    email: me.email,
    company: me.company || "",
    subject,
    message,
    rfq_id: str(rfq_id, 20),
    at: new Date().toISOString(),
    done: false
  });
  await env.USERS.put("msgs", JSON.stringify(msgs.slice(0, 300)));
  const e = escapeHtml;
  await sendMail(env, {
    to: env.ADMIN_EMAIL,
    reply_to: me.email,
    subject: `Buyer message: ${subject}`,
    html: `<h2>Message from a buyer</h2>
      <p><b>From:</b> ${e(me.name)} &lt;${e(me.email)}&gt;
        ${me.company ? " – " + e(me.company) : ""}</p>
      ${rfq_id ? `<p><b>Related request:</b> ${e(str(rfq_id, 20))}</p>` : ""}
      <p style="white-space:pre-wrap">${e(message)}</p>
      <p>Reply to this email to answer the buyer directly.</p>`
  });
  return [{ message: "Message sent. The admin will reply to " + me.email + "." }, 200];
}

export async function getTeam(_b, me, env) {
  const c = await ensureCompany(me, env);
  const members = [];
  for (const em of c.members) {
    const u = await getUser(em, env);
    if (u) members.push({ name: u.name, email: u.email, role: u.role || "buyer" });
  }
  return [
    {
      company: { name: c.name, limit: c.limit || 0 },
      members,
      invites: c.invites || [],
      me: { role: me.role || "owner" }
    },
    200
  ];
}

export async function inviteMember({ email, role }, me, env) {
  if (me.role !== "owner") return [{ error: "Only the account owner can invite colleagues." }, 403];
  email = str(email, 120).toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) return [{ error: "Enter a valid email." }, 400];
  if (!["buyer", "approver"].includes(role)) return [{ error: "Choose a role." }, 400];
  if (await getUser(email, env))
    return [{ error: "That email already has a JollyRx account." }, 409];
  const c = await ensureCompany(me, env);
  c.invites = (c.invites || [])
    .filter((i) => i.email !== email)
    .concat({ email, role, at: new Date().toISOString() });
  await saveCompany(c, env);
  await env.USERS.put(
    "invite:" + email,
    JSON.stringify({ companyId: c.id, role, invitedBy: me.name }),
    { expirationTtl: 30 * 86400 }
  );
  const first = String(env.ALLOWED_ORIGIN || "")
    .split(",")[0]
    .trim();
  const site = first && first !== "*" ? first : "";
  const register = site
    ? `<a href="${site}/login.html">Register here</a>`
    : "Open the JollyRx site and register";
  try {
    await sendMail(env, {
      to: email,
      reply_to: me.email,
      subject: `${me.name} invited you to ${c.name} on JollyRx`,
      html: `<p>${escapeHtml(me.name)} invited you to join <b>${escapeHtml(c.name)}</b>
          on JollyRx as <b>${role}</b>.</p>
        <p>${register}
          with this email address – your account is approved automatically.</p>`
    });
  } catch {}
  return [{ message: `Invitation sent to ${email}.`, invites: c.invites }, 200];
}

export async function setApprovalLimit({ limit }, me, env) {
  if (me.role !== "owner")
    return [{ error: "Only the account owner can change the approval limit." }, 403];
  limit = Number(limit);
  if (!Number.isFinite(limit) || limit < 0)
    return [{ error: "Enter 0 or a positive amount." }, 400];
  const c = await ensureCompany(me, env);
  c.limit = Math.round(limit);
  await saveCompany(c, env);
  return [
    {
      message: c.limit
        ? `Quotes above ${c.limit.toLocaleString("en-US")} now need approval.`
        : "Approval limit removed."
    },
    200
  ];
}

export async function createRequest({ kind, node, details }, me, env, request) {
  if (!["sample", "audit", "sourcing", "complaint", "forecast"].includes(kind))
    return [{ error: "Unknown request type." }, 400];
  if (kind !== "sourcing" && !(await nodeMoqs(env))[node])
    return [{ error: "Choose a product." }, 400];
  const d = details || {};
  let clean,
    qty = 0;
  if (kind === "sample") {
    qty = Number(d.qty);
    if (!(qty >= 1 && qty <= 1000))
      return [{ error: "Sample quantity must be between 1 and 1,000 units." }, 400];
    if (
      !["Analytical testing", "Stability study", "Bioequivalence", "Regulatory filing"].includes(
        d.purpose
      )
    )
      return [{ error: "Choose a purpose." }, 400];
    if (str(d.address, 300).length < 10) return [{ error: "Enter a full delivery address." }, 400];
    clean = { purpose: d.purpose, address: str(d.address, 300) };
  } else if (kind === "audit") {
    if (!["On-site", "Remote", "Questionnaire"].includes(d.type))
      return [{ error: "Choose an audit type." }, 400];
    clean = {
      type: d.type,
      preferredDate: /^\d{4}-\d{2}-\d{2}$/.test(d.preferredDate || "") ? d.preferredDate : "",
      org: str(d.org, 100),
      notes: str(d.notes, 300)
    };
  } else if (kind === "complaint") {
    if (!COMPLAINT_CATEGORIES.includes(d.category))
      return [{ error: "Choose what went wrong." }, 400];
    if (!SEVERITIES.includes(d.severity)) return [{ error: "Choose a severity." }, 400];
    if (str(d.description, 1000).length < 10)
      return [{ error: "Describe the problem (at least 10 characters)." }, 400];
    const rfqId = str(d.rfq_id, 20);
    if (rfqId && !(await loadOrders(me, env)).some((x) => x.id === rfqId))
      return [{ error: "Related order not found." }, 400];
    clean = {
      rfq_id: rfqId,
      batch_no: str(d.batch_no, 40),
      category: d.category,
      severity: d.severity,
      description: str(d.description, 1000)
    };
  } else if (kind === "forecast") {
    const months = (Array.isArray(d.months) ? d.months : [])
      .slice(0, 12)
      .map((m) => ({
        month: /^\d{4}-\d{2}$/.test(m && m.month) ? m.month : "",
        qty: Math.max(0, Math.round(Number(m && m.qty) || 0))
      }))
      .filter((m) => m.month);
    if (!months.some((m) => m.qty > 0))
      return [{ error: "Enter the quantity you expect for at least one month." }, 400];
    qty = months.reduce((a, m) => a + m.qty, 0);
    clean = { months, notes: str(d.notes, 300) };
  } else {
    if (str(d.molecule, 100).length < 2) return [{ error: "Enter the molecule you need." }, 400];
    clean = {
      molecule: str(d.molecule, 100),
      strength: str(d.strength, 60),
      form: str(d.form, 60),
      volume: str(d.volume, 60),
      market: MARKETS.includes(d.market) ? d.market : "",
      notes: str(d.notes, 300)
    };
  }
  const now = new Date().toISOString();
  const o = {
    id: newId(kind),
    kind,
    node: kind === "sourcing" ? "" : node,
    qty,
    buyer_name: me.name,
    createdBy: me.email,
    status: "Submitted",
    created: now,
    history: [{ status: "Submitted", at: now, note: "" }],
    details: clean
  };
  const orders = await loadOrders(me, env);
  orders.unshift(o);
  await saveOrders(me, orders, env);
  try {
    await emailAdminRequest(o, me, new URL(request.url).origin, env);
  } catch {}
  return [{ ok: true, id: o.id }, 200];
}
