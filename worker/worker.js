/**
 * JollyRx API – Cloudflare Worker
 * Routes: POST /catalog (masked catalog, read live from the Plant Vault)
 *         POST /captcha /register /login /forgot /reset /rfq /rfq/quick /chat
 *         POST /orders /account /account/update /account/password /contact /rfq/respond /rfq/po
 *              /request /team /team/invite /team/limit (logged in)
 *         /approve and /rfq-status (signed admin links)
 *         POST /admin/* (admin dashboard – Supabase admin login, see verifyAdmin)
 *
 * Bindings / secrets (all set in the root .env – see scripts/env.js):
 *   USERS (KV namespace), JWT_SECRET (also signs CAPTCHAs),
 *   CREATOR_URL   – optional Zoho Creator custom-API URL (contains its key); RFQs are copied there too
 *   VAULT_RFQ_KEY – key for public.log_rfq_from_api(), which logs RFQs into the Plant Vault
 *   RESEND_API_KEY, ADMIN_EMAIL, FROM_EMAIL,
 *   ALLOWED_ORIGIN – comma-separated site origins (storefront and admin dashboard)
 *   SUPABASE_URL, SUPABASE_ANON_KEY – used only to check an admin's Supabase login
 */

const enc = new TextEncoder();
// Masked catalog, read live from the Plant Vault (Supabase). The public role can only read
// these five columns: real plant name, address and licence never leave the vault.
const VAULT_COLUMNS = "node,molecule,form,cert,moq";
let catalogCache = { at: 0, rows: null };
async function vaultCatalog(env) {
  if (catalogCache.rows && Date.now() - catalogCache.at < 60000) return catalogCache.rows;
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/plants?select=${VAULT_COLUMNS}&order=node`,
    { headers: { apikey: env.SUPABASE_ANON_KEY } });
  if (!res.ok) throw new Error("vault unavailable");
  catalogCache = { at: Date.now(), rows: await res.json() };
  return catalogCache.rows;
}
const nodeMoqs = async env => Object.fromEntries((await vaultCatalog(env)).map(r => [r.node, r.moq]));

// Log one RFQ into the Plant Vault (always) and Zoho Creator (when CREATOR_URL is set), mapped to the Node ID
async function logRfq(record, env) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/log_rfq_from_api`, {
    method: "POST",
    headers: { apikey: env.SUPABASE_ANON_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ p_key: env.VAULT_RFQ_KEY, p_node: record.masked_node_id, p_buyer: record.buyer_name,
      p_email: record.email, p_qty: record.target_qty, p_company: record.company || null,
      p_message: [record.notes, record.below_moq ? "Below-MOQ exception requested." : "", `Ref ${record.rfq_id}`].filter(Boolean).join(" | ") })
  });
  if (!res.ok) throw new Error("vault log failed");
  if (env.CREATOR_URL) {
    try { await fetch(env.CREATOR_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(record) }); }
    catch {}   // the vault already has it; Creator is a copy
  }
}
const MARKETS = ["India", "Africa", "South-East Asia", "Latin America", "Middle East", "CIS", "Other"];
const DOCS = ["COA", "GMP certificate", "CTD dossier", "Stability data", "Product specification"];

export default {
  async fetch(request, env) {
    const origins = String(env.ALLOWED_ORIGIN || "*").split(",").map(x => x.trim()).filter(Boolean);
    const reqOrigin = request.headers.get("Origin") || "";
    const cors = {
      "Access-Control-Allow-Origin": origins.includes("*") ? "*" : origins.includes(reqOrigin) ? reqOrigin : origins[0],
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Vary": "Origin"
    };
    const json = (obj, status = 200) =>
      new Response(JSON.stringify(obj), { status, headers: { ...cors, "Content-Type": "application/json" } });

    if (request.method === "OPTIONS") return new Response(null, { headers: cors });

    const path = new URL(request.url).pathname;
    if (path === "/approve") return approvePage(request, env);
    if (path === "/rfq-status") return rfqStatusPage(request, env);
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }

    if (path === "/chat") {
      try { const [o, st] = await chat(body, request, env); return json(o, st); }
      catch { return json({ error: "Assistant unavailable." }, 502); }
    }

    if (path === "/captcha") return json(await newCaptcha(env));
    if (path === "/catalog") {
      try { return json({ catalog: await vaultCatalog(env) }); }
      catch { return json({ error: "Catalog unavailable." }, 502); }
    }

    // Admin dashboard routes: need a Supabase admin login
    const ADMIN = { "/admin/buyers": adminBuyers, "/admin/buyers/status": adminBuyerStatus,
                    "/admin/requests": adminRequests, "/admin/requests/update": adminRequestUpdate,
                    "/admin/requests/note": adminRequestNote, "/admin/messages": adminMessages,
                    "/admin/messages/done": adminMessageDone, "/admin/requests/message": adminMessage,
                    "/admin/requests/proof": adminProof, "/admin/requests/milestone": adminMilestone };
    if (ADMIN[path]) {
      try {
        const admin = await verifyAdmin(request, env);
        if (!admin) return json({ error: "Admin login required." }, 401);
        return json(...(await ADMIN[path](body, admin, env, request)));
      } catch { return json({ error: "Server error" }, 500); }
    }

    // Buyer portal routes: need a valid login (no CAPTCHA)
    const PORTAL = { "/orders": listOrders, "/account": getAccount, "/account/update": updateAccount,
                     "/account/password": changePassword, "/contact": contactAdmin,
                     "/rfq/respond": respondQuote, "/rfq/po": createPO, "/request": createRequest,
                     "/request/message": buyerMessage, "/rfq/artwork": buyerArtwork,
                     "/team": getTeam, "/team/invite": inviteMember, "/team/limit": setApprovalLimit };
    if (PORTAL[path]) {
      try {
        const me = await authUser(request, env);
        if (!me) return json({ error: "Please log in again." }, 401);
        return json(...(await PORTAL[path](body, me, env, request)));
      } catch { return json({ error: "Server error" }, 500); }
    }

    // Every other route needs a correct text CAPTCHA
    if (!(await verifyCaptcha(body.captcha_token, body.captcha_answer, env))) {
      return json({ error: "Incorrect or expired code. Please type the new code." }, 403);
    }

    try {
      if (path === "/register") return json(...(await register(body, request, env)));
      if (path === "/login")    return json(...(await login(body, env)));
      if (path === "/rfq")      return json(...(await rfq(body, request, env)));
      if (path === "/rfq/quick") return json(...(await quickRfq(body, request, env)));
      if (path === "/forgot")   return json(...(await forgotPassword(body, env)));
      if (path === "/reset")    return json(...(await resetPassword(body, env)));
    } catch (e) {
      return json({ error: "Server error" }, 500);
    }
    return json({ error: "Not found" }, 404);
  }
};

/* ---------- Text CAPTCHA ----------
   The answer is never sent to the browser: the token only carries an HMAC of it.
   Each code can be tried once (stored in KV) and expires after 5 minutes. */
const CAPTCHA_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";   // no 0/O, 1/I/L
const CAPTCHA_TTL = 300;

async function captchaSig(nonce, exp, answer, env) {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(env.JWT_SECRET),
    enc.encode(`captcha:${nonce}:${exp}:${String(answer).trim().toUpperCase()}`));
  return b64url(sig);
}

async function newCaptcha(env) {
  const rnd = crypto.getRandomValues(new Uint8Array(5));
  const code = Array.from(rnd, b => CAPTCHA_CHARS[b % CAPTCHA_CHARS.length]).join("");
  const nonce = b64url(crypto.getRandomValues(new Uint8Array(12)));
  const exp = Math.floor(Date.now() / 1000) + CAPTCHA_TTL;
  return { token: `${nonce}.${exp}.${await captchaSig(nonce, exp, code, env)}`, svg: captchaSvg(code) };
}

async function verifyCaptcha(token, answer, env) {
  const [nonce, exp, sig] = String(token || "").split(".");
  if (!nonce || !exp || !sig || !answer || Number(exp) < Date.now() / 1000) return false;
  const used = "cap:" + nonce;
  if (await env.USERS.get(used)) return false;           // one attempt per code
  await env.USERS.put(used, "1", { expirationTtl: CAPTCHA_TTL + 60 });
  return timingSafeEqual(sig, await captchaSig(nonce, exp, answer, env));
}

function captchaSvg(code) {
  const r = (a, b) => a + Math.random() * (b - a);
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="170" height="54" viewBox="0 0 170 54"><rect width="170" height="54" fill="#eef3f6"/>`;
  for (let i = 0; i < 6; i++)
    s += `<line x1="${r(0, 170)}" y1="${r(0, 54)}" x2="${r(0, 170)}" y2="${r(0, 54)}" stroke="#8fb0c2" stroke-width="${r(1, 2)}"/>`;
  [...code].forEach((c, i) => {
    const x = 18 + i * 29 + r(-3, 3), y = 37 + r(-5, 5);
    s += `<text x="${x}" y="${y}" font-family="Georgia,serif" font-size="${r(26, 32)}" font-weight="700" fill="#0b3a5e" transform="rotate(${r(-22, 22)} ${x} ${y})">${c}</text>`;
  });
  for (let i = 0; i < 25; i++) s += `<circle cx="${r(0, 170)}" cy="${r(0, 54)}" r="1.2" fill="#5d8aa3"/>`;
  return s + "</svg>";
}

/* ---------- Auth ---------- */
async function register({ name, email, password, company, phone }, request, env) {
  email = String(email || "").trim().toLowerCase();
  name = String(name || "").trim().slice(0, 100);
  if (!name || !/^\S+@\S+\.\S+$/.test(email) || String(password || "").length < 8)
    return [{ error: "Name, valid email and an 8+ character password are required." }, 400];
  phone = String(phone || "").trim().slice(0, 20);
  if (!/^\+?[\d\s().-]{7,20}$/.test(phone) || phone.replace(/\D/g, "").length < 7)
    return [{ error: "Enter a valid phone number (with country code, e.g. +91 98765 43210)." }, 400];
  if (await env.USERS.get("user:" + email)) return [{ error: "Account already exists." }, 409];

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt);
  const user = { name, email, phone, company: String(company || "").trim().slice(0, 120), salt: b64(salt), hash: b64(hash),
                 status: "pending", createdAt: new Date().toISOString() };

  // Invited by a colleague: join their company, approved straight away
  const inv = JSON.parse((await env.USERS.get("invite:" + email)) || "null");
  const invCo = inv && await getCompany(inv.companyId, env);
  if (invCo) {
    Object.assign(user, { companyId: invCo.id, role: inv.role, company: invCo.name, status: "approved" });
    invCo.members.push(email);
    invCo.invites = (invCo.invites || []).filter(i => i.email !== email);
    await saveCompany(invCo, env);
    await env.USERS.put("user:" + email, JSON.stringify(user));
    await env.USERS.delete("invite:" + email);
    try { await sendMail(env, { to: env.ADMIN_EMAIL, subject: `${email} joined ${invCo.name}`, html: `<p>${escapeHtml(name)} joined <b>${escapeHtml(invCo.name)}</b> as ${escapeHtml(inv.role)} (invited by ${escapeHtml(inv.invitedBy)}).</p>` }); } catch {}
    return [{ token: await signJWT({ email, name }, env.JWT_SECRET), user: { name, email, role: inv.role }, joined: true,
              message: `Welcome! You joined ${invCo.name}.` }, 201];
  }

  // New company: this person is its owner
  const co = { id: "co_" + b64url(crypto.getRandomValues(new Uint8Array(8))), name: user.company || name + "'s company",
               owner: email, members: [email], invites: [], limit: 0 };
  Object.assign(user, { companyId: co.id, role: "owner" });
  await saveCompany(co, env);
  await env.USERS.put("user:" + email, JSON.stringify(user));

  // Ask the admin to approve (a failure here must not break registration)
  try { await emailApprovalRequest({ name, email, phone, company: String(company || "").trim().slice(0, 120) }, new URL(request.url).origin, env); } catch {}
  return [{ pending: true, message: "Registered. Your account is awaiting admin approval – you will be emailed once approved." }, 201];
}

async function login({ email, password }, env) {
  email = String(email || "").trim().toLowerCase();
  const raw = await env.USERS.get("user:" + email);
  const bad = [{ error: "Invalid email or password." }, 401];
  if (!raw) return bad;
  const u = JSON.parse(raw);
  const hash = await pbkdf2(String(password || ""), unb64(u.salt));
  if (!timingSafeEqual(b64(hash), u.hash)) return bad;
  if (u.status === "rejected") return [{ error: "This account is not active. Please contact JollyRx." }, 403];
  if (u.status !== "approved") return [{ error: "Your account is awaiting admin approval." }, 403];
  return [{ token: await signJWT({ email, name: u.name }, env.JWT_SECRET), user: { name: u.name, email, role: u.role || "owner" } }, 200];
}

async function pbkdf2(password, salt) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 }, key, 256));
}

/* ---------- AI assistant (Google Gemini) ---------- */
const ASSISTANT_PROMPT = `You are the JollyRx website assistant. JollyRx is a B2B pharmaceutical contract-manufacturing platform.
Facts you may share: buyers browse formulations listed under masked Node IDs (e.g. NODE-BD-01) showing molecule, dosage form, certification (WHO-GMP or Schedule M) and MOQ. There is no retail pricing and no cart; buyers send a Request for Quote (RFQ) with name, target quantity and their account email. Real plant names, addresses and licence numbers are confidential and are never disclosed by the assistant. New buyers register, then an admin approves the account before they can log in or send RFQs. Approval is by email.
Rules: answer briefly (under 80 words). Never invent prices, plant identities, lead times or certifications. If asked for plant identities, politely decline. Never ask for or accept passwords or personal data in chat. If the user wants to register, sign up or create an account in any wording, reply with exactly [REGISTER] and nothing else (the website then asks for their details step by step). For anything you do not know, say the admin team will follow up after an RFQ.`;

async function chat(body, request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const key = "rl:" + ip + ":" + Math.floor(Date.now() / 3600000);
  const n = Number((await env.USERS.get(key)) || 0);
  if (n >= 30) return [{ error: "Too many messages. Please try again later." }, 429];
  await env.USERS.put(key, String(n + 1), { expirationTtl: 3700 });

  // Gemini roles are "user" and "model"; history must start with a user turn
  const contents = (Array.isArray(body.history) ? body.history : []).slice(-10)
    .map(m => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.content || "").slice(0, 1000) }] }));
  while (contents.length && contents[0].role !== "user") contents.shift();
  contents.push({ role: "user", parts: [{ text: String(body.message || "").slice(0, 1000) }] });

  const model = env.GEMINI_MODEL || "gemini-2.5-flash";
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": env.GEMINI_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: ASSISTANT_PROMPT + "\n\nReference data (answer ONLY from this and the facts above):\n" + String(body.context || "").slice(0, 4000) }] },
      contents,
      generationConfig: { maxOutputTokens: 400, temperature: 0.3 }
    })
  });
  if (!r.ok) return [{ error: "Assistant unavailable." }, 502];
  const d = await r.json();
  const parts = d.candidates?.[0]?.content?.parts || [];
  return [{ reply: parts.map(p => p.text || "").join("").trim() }, 200];
}

/* ---------- Forgot password (email OTP) ----------
   6-digit code, valid 10 minutes, max 5 wrong tries, one new code per minute.
   Only a hash of the code is stored. Replies never reveal whether an email is registered. */
const OTP_TTL = 600, OTP_TRIES = 5;
const otpHash = async (email, code, env) => b64url(await crypto.subtle.sign("HMAC",
  await hmacKey(env.JWT_SECRET), enc.encode(`otp:${email}:${code}`)));

async function forgotPassword({ email }, env) {
  email = String(email || "").trim().toLowerCase();
  const generic = [{ ok: true, message: "If that email is registered, a 6-digit code has been sent to it. It is valid for 10 minutes." }, 200];
  if (!/^\S+@\S+\.\S+$/.test(email)) return [{ error: "Please enter a valid email." }, 400];
  if (await env.USERS.get("otpcd:" + email)) return [{ error: "A code was just sent. Please wait a minute before asking for another." }, 429];
  await env.USERS.put("otpcd:" + email, "1", { expirationTtl: 60 });

  const raw = await env.USERS.get("user:" + email);
  if (!raw) return generic;
  const u = JSON.parse(raw);

  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1000000;
  const code = String(n).padStart(6, "0");
  const exp = Math.floor(Date.now() / 1000) + OTP_TTL;
  await env.USERS.put("otp:" + email, JSON.stringify({ hash: await otpHash(email, code, env), tries: 0, exp }), { expirationTtl: OTP_TTL });

  await sendMail(env, {
    to: email,
    subject: `${code} is your JollyRx password reset code`,
    html: `<p>Hi ${escapeHtml(u.name)},</p>
      <p>Your JollyRx password reset code is:</p>
      <p style="font-size:30px;font-weight:700;letter-spacing:8px;color:#0b3a5e">${code}</p>
      <p>It expires in 10 minutes. If you did not ask for this, ignore this email – your password stays the same.</p>`
  });
  return generic;
}

async function resetPassword({ email, otp, password }, env) {
  email = String(email || "").trim().toLowerCase();
  if (String(password || "").length < 8) return [{ error: "New password must be at least 8 characters." }, 400];
  const bad = [{ error: "Invalid or expired code. Request a new one." }, 400];

  const raw = await env.USERS.get("otp:" + email);
  if (!raw) return bad;
  const rec = JSON.parse(raw);
  const left = rec.exp - Math.floor(Date.now() / 1000);
  if (left <= 0 || rec.tries >= OTP_TRIES) { await env.USERS.delete("otp:" + email); return bad; }

  if (!timingSafeEqual(rec.hash, await otpHash(email, String(otp || "").trim(), env))) {
    rec.tries++;
    await env.USERS.put("otp:" + email, JSON.stringify(rec), { expirationTtl: Math.max(60, left) });
    const remaining = OTP_TRIES - rec.tries;
    return [{ error: remaining > 0 ? `Wrong code. ${remaining} attempt(s) left.` : "Too many wrong attempts. Request a new code." }, 400];
  }

  const userRaw = await env.USERS.get("user:" + email);
  if (!userRaw) return bad;
  const u = JSON.parse(userRaw);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  u.salt = b64(salt);
  u.hash = b64(await pbkdf2(password, salt));
  await env.USERS.put("user:" + email, JSON.stringify(u));
  await env.USERS.delete("otp:" + email);

  try {
    await sendMail(env, { to: email, subject: "Your JollyRx password was changed",
      html: `<p>Hi ${escapeHtml(u.name)},</p><p>Your password was just reset. If this wasn't you, contact the JollyRx admin immediately.</p>` });
  } catch {}
  return [{ ok: true, message: u.status === "approved"
    ? "Password updated. You can log in now."
    : "Password updated. You can log in once the admin approves your account." }, 200];
}

/* ---------- Buyer portal ---------- */
// Admin-settable statuses per request type. The others (Negotiating, Awaiting approval, Accepted,
// PO issued, Declined) are set by the buyer's own actions.
const FLOWS = {
  rfq:      ["Under review", "Quoted", "Tech transfer", "Exhibit batch", "Commercial batch", "QC release", "Dispatched", "Delivered", "Closed", "Rejected"],
  sample:   ["Approved", "Dispatched", "Delivered", "Rejected"],
  audit:    ["Scheduled", "Completed", "Rejected"],
  sourcing: ["Searching", "Match found", "No match"],
  complaint: ["Investigating", "CAPA in progress", "Closed", "Rejected"],
  forecast: ["Confirmed", "Partially confirmed", "Declined"]
};
const PRODUCTION = ["Tech transfer", "Exhibit batch", "Commercial batch", "QC release", "Dispatched", "Delivered"];
const ID_PREFIX = { rfq: "RFQ", sample: "SMP", audit: "AUD", sourcing: "SRC", complaint: "CMP", forecast: "FCT" };
const PAY_TERMS = ["Advance payment", "LC at sight", "Net 30", "Net 60"];
const newId = kind => ID_PREFIX[kind] + "-" + b64url(crypto.getRandomValues(new Uint8Array(6))).replace(/[^A-Za-z0-9]/g, "").slice(0, 6).toUpperCase();
const str = (v, n) => String(v ?? "").trim().slice(0, n);

// Orders and requests are shared by everyone in the same company
const ordersKey = u => "rfqs:" + (u.companyId || u.email);
const loadOrders = async (u, env) => JSON.parse((await env.USERS.get(ordersKey(u))) || "[]");
const saveOrders = (u, orders, env) => env.USERS.put(ordersKey(u), JSON.stringify(orders.slice(0, 300)));
const getUser = async (email, env) => JSON.parse((await env.USERS.get("user:" + email)) || "null");
const getCompany = async (id, env) => id ? JSON.parse((await env.USERS.get("company:" + id)) || "null") : null;
const saveCompany = (c, env) => env.USERS.put("company:" + c.id, JSON.stringify(c));
const quoteValue = o => (o.quote ? Math.round(o.quote.price * o.qty * 100) / 100 : 0);
const quoteExpired = o => !!(o.quote && o.quote.validUntil && new Date(o.quote.validUntil + "T23:59:59Z") < new Date());

// Accounts created before teams existed get their own company (and keep their orders)
async function ensureCompany(u, env) {
  if (u.companyId) return getCompany(u.companyId, env);
  const c = { id: "co_" + b64url(crypto.getRandomValues(new Uint8Array(8))), name: u.company || u.name + "'s company",
              owner: u.email, members: [u.email], invites: [], limit: 0 };
  const old = await env.USERS.get("rfqs:" + u.email);
  u.companyId = c.id; u.role = "owner";
  await saveCompany(c, env);
  await env.USERS.put("user:" + u.email, JSON.stringify(u));
  if (old) await env.USERS.put(ordersKey(u), old);
  return c;
}

async function authUser(request, env) {
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  const t = await verifyJWT(token, env.JWT_SECRET);
  if (!t) return null;
  const u = await getUser(t.email, env);
  if (!u || u.status !== "approved") return null;
  await ensureCompany(u, env);
  return u;
}

async function listOrders(_b, me, env) {
  return [{ orders: (await loadOrders(me, env)).map(publicOrder) }, 200];
}

async function getAccount(_b, me, env) {
  const c = await getCompany(me.companyId, env);
  return [{ account: { name: me.name, email: me.email, company: c ? c.name : me.company || "", role: me.role || "owner",
            status: me.status, createdAt: me.createdAt || null, approvalLimit: c ? c.limit || 0 : 0 } }, 200];
}

async function updateAccount({ name, company }, me, env) {
  name = str(name, 100);
  if (name.length < 2) return [{ error: "Please enter your full name." }, 400];
  me.name = name;
  me.company = str(company, 120);
  await env.USERS.put("user:" + me.email, JSON.stringify(me));
  const c = await getCompany(me.companyId, env);
  if (c && me.role === "owner" && me.company) { c.name = me.company; await saveCompany(c, env); }
  return [{ message: "Profile saved.", token: await signJWT({ email: me.email, name }, env.JWT_SECRET),
            user: { name, email: me.email, role: me.role }, account: { name, email: me.email, company: me.company } }, 200];
}

async function changePassword({ current, password }, me, env) {
  if (String(password || "").length < 8) return [{ error: "New password must be at least 8 characters." }, 400];
  const hash = await pbkdf2(String(current || ""), unb64(me.salt));
  if (!timingSafeEqual(b64(hash), me.hash)) return [{ error: "Current password is incorrect." }, 400];
  const salt = crypto.getRandomValues(new Uint8Array(16));
  me.salt = b64(salt);
  me.hash = b64(await pbkdf2(password, salt));
  await env.USERS.put("user:" + me.email, JSON.stringify(me));
  try {
    await sendMail(env, { to: me.email, subject: "Your JollyRx password was changed",
      html: `<p>Hi ${escapeHtml(me.name)},</p><p>Your password was changed from your account settings. If this wasn't you, contact the JollyRx admin immediately.</p>` });
  } catch {}
  return [{ message: "Password updated." }, 200];
}

async function contactAdmin({ subject, message, rfq_id }, me, env) {
  subject = str(subject, 120);
  message = str(message, 3000);
  if (!subject || message.length < 5) return [{ error: "Please add a subject and a message." }, 400];
  const key = "contact:" + me.email + ":" + Math.floor(Date.now() / 3600000);
  const n = Number((await env.USERS.get(key)) || 0);
  if (n >= 5) return [{ error: "You've sent several messages this hour. Please wait a little." }, 429];
  await env.USERS.put(key, String(n + 1), { expirationTtl: 3700 });
  const msgs = JSON.parse((await env.USERS.get("msgs")) || "[]");
  msgs.unshift({ id: "MSG-" + b64url(crypto.getRandomValues(new Uint8Array(6))).replace(/[^A-Za-z0-9]/g, "").slice(0, 6).toUpperCase(),
                 name: me.name, email: me.email, company: me.company || "", subject, message,
                 rfq_id: str(rfq_id, 20), at: new Date().toISOString(), done: false });
  await env.USERS.put("msgs", JSON.stringify(msgs.slice(0, 300)));
  const e = escapeHtml;
  await sendMail(env, {
    to: env.ADMIN_EMAIL, reply_to: me.email,
    subject: `Buyer message: ${subject}`,
    html: `<h2>Message from a buyer</h2>
      <p><b>From:</b> ${e(me.name)} &lt;${e(me.email)}&gt;${me.company ? " – " + e(me.company) : ""}</p>
      ${rfq_id ? `<p><b>Related request:</b> ${e(str(rfq_id, 20))}</p>` : ""}
      <p style="white-space:pre-wrap">${e(message)}</p>
      <p>Reply to this email to answer the buyer directly.</p>`
  });
  return [{ message: "Message sent. The admin will reply to " + me.email + "." }, 200];
}

/* ---------- Company team: members, invites, approval limit ---------- */
async function getTeam(_b, me, env) {
  const c = await ensureCompany(me, env);
  const members = [];
  for (const em of c.members) {
    const u = await getUser(em, env);
    if (u) members.push({ name: u.name, email: u.email, role: u.role || "buyer" });
  }
  return [{ company: { name: c.name, limit: c.limit || 0 }, members, invites: c.invites || [], me: { role: me.role || "owner" } }, 200];
}

async function inviteMember({ email, role }, me, env) {
  if (me.role !== "owner") return [{ error: "Only the account owner can invite colleagues." }, 403];
  email = str(email, 120).toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) return [{ error: "Enter a valid email." }, 400];
  if (!["buyer", "approver"].includes(role)) return [{ error: "Choose a role." }, 400];
  if (await getUser(email, env)) return [{ error: "That email already has a JollyRx account." }, 409];
  const c = await ensureCompany(me, env);
  c.invites = (c.invites || []).filter(i => i.email !== email).concat({ email, role, at: new Date().toISOString() });
  await saveCompany(c, env);
  await env.USERS.put("invite:" + email, JSON.stringify({ companyId: c.id, role, invitedBy: me.name }), { expirationTtl: 30 * 86400 });
  const first = String(env.ALLOWED_ORIGIN || "").split(",")[0].trim();
  const site = first && first !== "*" ? first : "";
  try {
    await sendMail(env, { to: email, reply_to: me.email, subject: `${me.name} invited you to ${c.name} on JollyRx`,
      html: `<p>${escapeHtml(me.name)} invited you to join <b>${escapeHtml(c.name)}</b> on JollyRx as <b>${role}</b>.</p>
        <p>${site ? `<a href="${site}/login.html">Register here</a>` : "Open the JollyRx site and register"} with this email address – your account is approved automatically.</p>` });
  } catch {}
  return [{ message: `Invitation sent to ${email}.`, invites: c.invites }, 200];
}

async function setApprovalLimit({ limit }, me, env) {
  if (me.role !== "owner") return [{ error: "Only the account owner can change the approval limit." }, 403];
  limit = Number(limit);
  if (!Number.isFinite(limit) || limit < 0) return [{ error: "Enter 0 or a positive amount." }, 400];
  const c = await ensureCompany(me, env);
  c.limit = Math.round(limit);
  await saveCompany(c, env);
  return [{ message: c.limit ? `Quotes above ${c.limit.toLocaleString("en-US")} now need approval.` : "Approval limit removed." }, 200];
}

/* ---------- Sample / audit / sourcing requests ---------- */
async function createRequest({ kind, node, details }, me, env, request) {
  if (!["sample", "audit", "sourcing", "complaint", "forecast"].includes(kind)) return [{ error: "Unknown request type." }, 400];
  if (kind !== "sourcing" && !(await nodeMoqs(env))[node]) return [{ error: "Choose a product." }, 400];
  const d = details || {};
  let clean, qty = 0;
  if (kind === "sample") {
    qty = Number(d.qty);
    if (!(qty >= 1 && qty <= 1000)) return [{ error: "Sample quantity must be between 1 and 1,000 units." }, 400];
    if (!["Analytical testing", "Stability study", "Bioequivalence", "Regulatory filing"].includes(d.purpose)) return [{ error: "Choose a purpose." }, 400];
    if (str(d.address, 300).length < 10) return [{ error: "Enter a full delivery address." }, 400];
    clean = { purpose: d.purpose, address: str(d.address, 300) };
  } else if (kind === "audit") {
    if (!["On-site", "Remote", "Questionnaire"].includes(d.type)) return [{ error: "Choose an audit type." }, 400];
    clean = { type: d.type, preferredDate: /^\d{4}-\d{2}-\d{2}$/.test(d.preferredDate || "") ? d.preferredDate : "",
              org: str(d.org, 100), notes: str(d.notes, 300) };
  } else if (kind === "complaint") {
    if (!COMPLAINT_CATEGORIES.includes(d.category)) return [{ error: "Choose what went wrong." }, 400];
    if (!SEVERITIES.includes(d.severity)) return [{ error: "Choose a severity." }, 400];
    if (str(d.description, 1000).length < 10) return [{ error: "Describe the problem (at least 10 characters)." }, 400];
    const rfqId = str(d.rfq_id, 20);
    if (rfqId && !(await loadOrders(me, env)).some(x => x.id === rfqId)) return [{ error: "Related order not found." }, 400];
    clean = { rfq_id: rfqId, batch_no: str(d.batch_no, 40), category: d.category, severity: d.severity, description: str(d.description, 1000) };
  } else if (kind === "forecast") {
    const months = (Array.isArray(d.months) ? d.months : []).slice(0, 12)
      .map(m => ({ month: /^\d{4}-\d{2}$/.test(m && m.month) ? m.month : "", qty: Math.max(0, Math.round(Number(m && m.qty) || 0)) }))
      .filter(m => m.month);
    if (!months.some(m => m.qty > 0)) return [{ error: "Enter the quantity you expect for at least one month." }, 400];
    qty = months.reduce((a, m) => a + m.qty, 0);
    clean = { months, notes: str(d.notes, 300) };
  } else {
    if (str(d.molecule, 100).length < 2) return [{ error: "Enter the molecule you need." }, 400];
    clean = { molecule: str(d.molecule, 100), strength: str(d.strength, 60), form: str(d.form, 60),
              volume: str(d.volume, 60), market: MARKETS.includes(d.market) ? d.market : "", notes: str(d.notes, 300) };
  }
  const now = new Date().toISOString();
  const o = { id: newId(kind), kind, node: kind === "sourcing" ? "" : node, qty, buyer_name: me.name, createdBy: me.email,
              status: "Submitted", created: now, history: [{ status: "Submitted", at: now, note: "" }], details: clean };
  const orders = await loadOrders(me, env);
  orders.unshift(o);
  await saveOrders(me, orders, env);
  try { await emailAdminRequest(o, me, new URL(request.url).origin, env); } catch {}
  return [{ ok: true, id: o.id }, 200];
}

async function emailAdminRequest(o, me, origin, env) {
  const e = escapeHtml, label = { sample: "Sample request", audit: "Audit request", sourcing: "Sourcing request",
                                   complaint: "QUALITY COMPLAINT", forecast: "Demand forecast" }[o.kind];
  const link = `${origin}/rfq-status?email=${encodeURIComponent(me.email)}&id=${o.id}&sig=${await rfqSig(me.email, o.id, env)}`;
  await sendMail(env, { to: env.ADMIN_EMAIL, reply_to: me.email, subject: `${label} ${o.id}${o.node ? " – " + o.node : ""}`,
    html: `<h2>${label}</h2><p><b>ID:</b> ${e(o.id)} · <a href="${link}">Update status</a></p>
      <p><b>Buyer:</b> ${e(me.name)} (${e(me.email)})${me.company ? " – " + e(me.company) : ""}</p>
      ${o.node ? `<p><b>Node:</b> ${e(o.node)}${o.qty ? " · " + e(o.qty) + " units" : ""}</p>` : ""}
      ${Object.entries(o.details).filter(([, v]) => v && (!Array.isArray(v) || v.length)).map(([k, v]) =>
        `<p><b>${e(k)}:</b> ${Array.isArray(v) ? v.map(m => `${e(m.month)}: ${e(Number(m.qty).toLocaleString("en-US"))}`).join(" · ") : e(v)}</p>`).join("")}` });
}

/* Admin: update any request from the signed link in its email */
const rfqSig = (email, id, env) => hmacKey(env.JWT_SECRET).then(k =>
  crypto.subtle.sign("HMAC", k, enc.encode("rfqstatus:" + email + ":" + id))).then(b64url);

async function rfqStatusPage(request, env) {
  const e = escapeHtml;
  const page = (title, body) => new Response(
    `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
     <body style="font-family:system-ui;max-width:560px;margin:50px auto;padding:0 20px;color:#14304a">
     <h2>${title}</h2>${body}</body>`, { headers: { "Content-Type": "text/html; charset=utf-8" } });
  const input = (name, attrs = "") => `<input name="${name}" ${attrs} style="padding:8px;width:100%;box-sizing:border-box">`;

  let f = null, q;
  if (request.method === "POST") { f = await request.formData(); q = k => f.get(k); }
  else { const sp = new URL(request.url).searchParams; q = k => sp.get(k); }
  const email = String(q("email") || "").toLowerCase(), id = String(q("id") || ""), sig = String(q("sig") || "");
  if (!email || !id || !timingSafeEqual(sig, await rfqSig(email, id, env))) return page("Invalid link", "<p>This link is not valid.</p>");

  const owner = await getUser(email, env);
  if (!owner) return page("Not found", "<p>Buyer not found.</p>");
  const orders = await loadOrders(owner, env);
  const o = orders.find(x => x.id === id);
  if (!o) return page("Not found", "<p>Request not found.</p>");
  const kind = o.kind || "rfq";

  if (f) {
    const err = applyAdminUpdate(o, q, new Date().toISOString(), "admin (email link)");
    if (err) return page("Cannot update", `<p>${e(err)} Go back and try again.</p>`);
    await saveOrders(owner, orders, env);
    try { await notifyBuyer(o, env); } catch {}
    const status = o.status;
    return page("Updated ✓", `<p>${e(id)} is now <b>${e(status)}</b>. The buyer has been emailed.</p>`);
  }

  const opts = FLOWS[kind].map(st => `<option${st === o.status ? " selected" : ""}>${st}</option>`).join("");
  const last = (o.counters || []).at(-1);
  return page(`Update ${e(id)}`, `
    <p><b>Buyer:</b> ${e(o.buyer_name)} (${e(email)})<br>${o.node ? `<b>Node:</b> ${e(o.node)}<br>` : ""}${o.qty ? `<b>Quantity:</b> ${e(o.qty)}${o.belowMoq ? " <b style='color:#b3261e'>(below MOQ – buyer asked for an exception)</b>" : ""}<br>` : ""}<b>Current status:</b> ${e(o.status)}</p>
    ${o.details ? `<p>${Object.entries(o.details).filter(([, v]) => v).map(([k, v]) => `<b>${e(k)}:</b> ${Array.isArray(v) ? v.map(m => `${e(m.month)}: ${e(m.qty)}`).join(" · ") : e(v)}`).join("<br>")}</p>` : ""}
    ${kind === "rfq" ? `<p><b>Market:</b> ${e(o.market || "—")} · <b>Delivery by:</b> ${e(o.deliveryBy || "—")} · <b>Docs:</b> ${e((o.docs || []).join(", ") || "—")}</p>` : ""}
    ${o.quote ? `<p><b>Current quote v${o.quote.version || 1}:</b> ${e(o.quote.currency)} ${e(o.quote.price)}/unit, ${e(o.quote.leadTime)}</p>` : ""}
    ${last ? `<p style="background:#fff3dc;padding:10px;border-radius:8px"><b>Buyer counter-offer:</b> ${e(o.quote ? o.quote.currency : "")} ${e(last.price)}/unit${last.leadTime ? ", lead time " + e(last.leadTime) : ""}${last.message ? "<br>“" + e(last.message) + "”" : ""}</p>` : ""}
    ${o.po ? `<p><b>PO:</b> ${e(o.po.number)} · ${e(o.po.terms)} · ship to ${e(o.po.address)}</p>` : ""}
    <form method="POST">
      <input type="hidden" name="email" value="${e(email)}"><input type="hidden" name="id" value="${e(id)}"><input type="hidden" name="sig" value="${e(sig)}">
      <p><label>New status<br><select name="status" style="padding:8px;width:100%">${opts}</select></label></p>
      ${kind === "rfq" ? `
      <fieldset style="border:1px solid #dde5ea;border-radius:8px;padding:10px 14px"><legend>Quote (when status is Quoted – sending again creates a new version)</legend>
        <p><label>Unit price<br>${input("price", 'type="number" step="0.0001" min="0"')}</label>
           <select name="currency" style="padding:8px;margin-top:6px"><option>USD</option><option>INR</option><option>EUR</option></select></p>
        <p><label>Lead time<br>${input("lead_time", 'placeholder="e.g. 6 weeks"')}</label></p>
        <p><label>Valid until<br>${input("valid_until", 'type="date"')}</label>
           <label>Incoterm <select name="incoterm" style="padding:8px"><option>FOB</option><option>CIF</option><option>EXW</option><option>DAP</option></select></label></p>
      </fieldset>
      <fieldset style="border:1px solid #dde5ea;border-radius:8px;padding:10px 14px;margin-top:10px"><legend>Production batch (for production statuses)</legend>
        <p><label>Batch number<br>${input("batch_no")}</label></p>
        <p><label>Batch quantity<br>${input("batch_qty", 'type="number" min="0"')}</label></p>
        <p><label>CoA link (https://…)<br>${input("coa_url")}</label></p>
      </fieldset>
      <p><label>Document vault – one per line: <i>Name | https://link | expiry YYYY-MM-DD</i><br>
        <textarea name="vault" rows="3" style="width:100%;padding:8px;box-sizing:border-box" placeholder="GMP certificate | https://workdrive.zoho.com/... | 2027-09-30">${e((o.vault || []).map(d => [d.name, d.url, d.expiry].filter(Boolean).join(" | ")).join("\n"))}</textarea></label></p>` : ""}
      <p><label>Note to buyer (optional)<br><textarea name="note" rows="3" style="width:100%;padding:8px;box-sizing:border-box"></textarea></label></p>
      <button style="background:#0b3a5e;color:#fff;border:0;padding:12px 22px;border-radius:6px;font-size:15px;cursor:pointer">Update</button>
    </form>`);
}


/* ---------- Admin dashboard API (jollyhealthcare admin app) ----------
   The admin signs in to Supabase; we accept that access token only if Supabase says the user
   is an admin (the public.is_admin() function). No separate admin password exists. */
const adminCache = new Map();
async function verifyAdmin(request, env) {
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  if (!token || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return null;
  const hit = adminCache.get(token);
  if (hit && hit.exp > Date.now()) return hit.email;
  const base = env.SUPABASE_URL.replace(/\/$/, "");
  const h = { apikey: env.SUPABASE_ANON_KEY, Authorization: "Bearer " + token };
  const [u, a] = await Promise.all([
    fetch(base + "/auth/v1/user", { headers: h }),
    fetch(base + "/rest/v1/rpc/is_admin", { method: "POST", headers: { ...h, "Content-Type": "application/json" }, body: "{}" })
  ]);
  if (!u.ok || !a.ok) return null;
  const user = await u.json(), isAdmin = await a.json();
  if (isAdmin !== true || !user || !user.email) return null;
  adminCache.set(token, { email: user.email, exp: Date.now() + 60000 });
  if (adminCache.size > 200) adminCache.delete(adminCache.keys().next().value);
  return user.email;
}

async function listKeys(env, prefix) {
  const names = [];
  let cursor;
  do {
    const r = await env.USERS.list({ prefix, cursor });
    r.keys.forEach(k => names.push(k.name));
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  return names;
}

// Internal fields never go back to buyers
const publicOrder = o => {
  const { adminNotes, ...rest } = o;
  if (rest.history) rest.history = rest.history.map(({ by, ...h }) => h);
  if (rest.thread) rest.thread = rest.thread.map(({ by, ...t }) => t);
  return rest;
};

async function adminBuyers(_b, admin, env) {
  const buyers = [], companies = {};
  for (const k of await listKeys(env, "user:")) {
    const u = JSON.parse((await env.USERS.get(k)) || "null");
    if (!u) continue;
    if (u.companyId && !(u.companyId in companies)) companies[u.companyId] = await getCompany(u.companyId, env);
    const c = companies[u.companyId];
    buyers.push({ name: u.name, email: u.email, phone: u.phone || "", company: c ? c.name : u.company || "", companyId: u.companyId || "",
                  role: u.role || "owner", status: u.status, createdAt: u.createdAt || null,
                  approvalLimit: c ? c.limit || 0 : 0, team: c ? c.members.length : 1 });
  }
  buyers.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return [{ buyers }, 200];
}

async function adminBuyerStatus({ email, status }, admin, env) {
  email = str(email, 120).toLowerCase();
  if (!["approved", "rejected"].includes(status)) return [{ error: "Invalid status." }, 400];
  const u = await getUser(email, env);
  if (!u) return [{ error: "Buyer not found." }, 404];
  const was = u.status;
  u.status = status;
  u.statusBy = admin; u.statusAt = new Date().toISOString();
  await env.USERS.put("user:" + email, JSON.stringify(u));
  if (was !== status) {
    try {
      await sendMail(env, status === "approved"
        ? { to: email, subject: "Your JollyRx account is approved",
            html: `<p>Hi ${escapeHtml(u.name)},</p><p>Your buyer account has been approved. You can now log in and request quotes.</p>` }
        : { to: email, subject: "Your JollyRx account",
            html: `<p>Hi ${escapeHtml(u.name)},</p><p>Your buyer account is not active. Reply to this email if you think this is a mistake.</p>` });
    } catch {}
  }
  return [{ message: `${email} is now ${status}.` }, 200];
}

async function adminRequests(_b, admin, env) {
  const out = [];
  for (const k of await listKeys(env, "rfqs:")) {
    const key = k.slice(5), orders = JSON.parse((await env.USERS.get(k)) || "[]");
    const c = key.startsWith("co_") ? await getCompany(key, env) : null;
    orders.forEach(o => out.push({ ...o, kind: o.kind || "rfq", key, company: c ? c.name : "" }));
  }
  out.sort((a, b) => String(b.created).localeCompare(String(a.created)));
  return [{ requests: out }, 200];
}

async function findOrder(key, id, env) {
  key = str(key, 80);
  const orders = JSON.parse((await env.USERS.get("rfqs:" + key)) || "[]");
  return { orders, o: orders.find(x => x.id === id), save: () => env.USERS.put("rfqs:" + key, JSON.stringify(orders.slice(0, 300))) };
}

async function adminRequestUpdate(body, admin, env) {
  const { orders, o, save } = await findOrder(body.key, String(body.id || ""), env);
  if (!o) return [{ error: "Request not found." }, 404];
  const err = applyAdminUpdate(o, k => (body[k] == null ? null : String(body[k])), new Date().toISOString(), admin);
  if (err) return [{ error: err }, 400];
  await save();
  try { await notifyBuyer(o, env); } catch {}
  return [{ message: `${o.id} is now ${o.status}. The buyer has been emailed.`, order: { ...o, kind: o.kind || "rfq" } }, 200];
}

async function adminRequestNote({ key, id, note }, admin, env) {
  note = str(note, 2000);
  if (!note) return [{ error: "Write a note first." }, 400];
  const { o, save } = await findOrder(key, String(id || ""), env);
  if (!o) return [{ error: "Request not found." }, 404];
  (o.adminNotes = o.adminNotes || []).push({ note, by: admin, at: new Date().toISOString() });
  await save();
  return [{ message: "Note added.", order: { ...o, kind: o.kind || "rfq" } }, 200];
}

async function adminMessages(_b, admin, env) {
  return [{ messages: JSON.parse((await env.USERS.get("msgs")) || "[]") }, 200];
}

async function adminMessageDone({ id, done }, admin, env) {
  const msgs = JSON.parse((await env.USERS.get("msgs")) || "[]");
  const m = msgs.find(x => x.id === id);
  if (!m) return [{ error: "Message not found." }, 404];
  m.done = done !== false; m.doneBy = admin; m.doneAt = new Date().toISOString();
  await env.USERS.put("msgs", JSON.stringify(msgs));
  return [{ message: m.done ? "Marked as done." : "Reopened." }, 200];
}

/* Shared by the emailed admin link and the admin dashboard. q(name) returns a form value or null.
   Returns an error message, or null when the update was applied. */
function applyAdminUpdate(o, q, now, actor) {
  const kind = o.kind || "rfq";
  const status = String(q("status") || ""), note = str(q("note"), 500);
  if (!FLOWS[kind].includes(status)) return "Please choose a valid status.";
  if (kind === "rfq" && status === "Quoted") {
    const price = Number(q("price"));
    if (!(price > 0)) return "Enter a unit price to send a quote.";
    if (o.quote) (o.quotes = o.quotes || []).push(o.quote);            // keep earlier versions
    o.quote = { version: (o.quote ? o.quote.version || 1 : 0) + 1, price,
                currency: ["INR", "USD", "EUR"].includes(q("currency")) ? q("currency") : "USD",
                leadTime: str(q("lead_time"), 60), validUntil: /^\d{4}-\d{2}-\d{2}$/.test(q("valid_until") || "") ? q("valid_until") : "",
                incoterm: ["FOB", "CIF", "EXW", "DAP"].includes(q("incoterm")) ? q("incoterm") : "FOB", at: now };
  }
  if (kind === "rfq" && PRODUCTION.includes(status) && str(q("batch_no"), 40)) {
    (o.batches = o.batches || []).push({ no: str(q("batch_no"), 40), qty: Number(q("batch_qty")) || 0, stage: status,
                                         coa: /^https:\/\//.test(q("coa_url") || "") ? str(q("coa_url"), 500) : "", at: now });
  }
  // The vault field holds the full document list ("Name | https://link | YYYY-MM-DD" per line); sending it replaces the list
  if (kind === "rfq" && q("vault") !== null) {
    o.vault = String(q("vault")).split("\n").map(l => l.split("|").map(x => x.trim()))
      .filter(p => p[0] && /^https:\/\//.test(p[1] || "")).slice(0, 20)
      .map(([name, url, expiry]) => ({ name: name.slice(0, 80), url: url.slice(0, 500), expiry: /^\d{4}-\d{2}-\d{2}$/.test(expiry || "") ? expiry : "" }));
  }
  o.status = status;
  o.history.push({ status, at: now, note, ...(actor ? { by: actor } : {}) });
  return null;
}

async function notifyBuyer(o, env) {
  const e = escapeHtml, to = o.createdBy || o.email;
  if (!to) return;
  const last = o.history.at(-1);
  await sendMail(env, { to, subject: `Your ${o.id} is now: ${o.status}`,
    html: `<p>Your request <b>${e(o.id)}</b>${o.node ? ` (${e(o.node)})` : ""} is now <b>${e(o.status)}</b>.</p>
      ${o.status === "Quoted" && o.quote ? `<p><b>Quote v${o.quote.version}:</b> ${e(o.quote.currency)} ${e(o.quote.price)} per unit, ${e(o.quote.incoterm)}, lead time ${e(o.quote.leadTime || "—")}, valid until ${e(o.quote.validUntil || "—")}. Log in to accept, negotiate or decline.</p>` : ""}
      ${last && last.note ? `<p><b>Note from JollyRx:</b> ${e(last.note)}</p>` : ""}<p>Track it under “Track” after logging in.</p>` });
}


/* ---------- Collaboration: message threads, artwork proofs, payment milestones ---------- */
const COMPLAINT_CATEGORIES = ["Quality defect", "Packaging / labelling", "Documentation", "Quantity mismatch", "Damaged in transit", "Other"];
const SEVERITIES = ["Critical", "Major", "Minor"];
const ARTWORK_OPEN = ["Accepted", "PO issued", "Tech transfer", "Exhibit batch", "Commercial batch"];   // before QC release
const ORDER_STAGES = ["PO issued", "Tech transfer", "Exhibit batch", "Commercial batch", "QC release", "Dispatched", "Delivered"];

// Payment schedule created with the PO. trigger = the order stage at which the milestone falls due.
function milestonePlan(plan, terms, value) {
  const rows = plan === "30-40-30"
    ? [["Advance", 30, "PO issued"], ["After QC release", 40, "QC release"], ["On delivery", 30, "Delivered"]]
    : terms === "Advance payment" ? [["Advance", 100, "PO issued"]]
    : terms === "LC at sight" ? [["LC at sight (on dispatch)", 100, "Dispatched"]]
    : [[terms + " after delivery", 100, "Delivered"]];
  return rows.map(([label, pct, trigger]) => ({ label, pct, trigger, amount: Math.round(value * pct) / 100, status: "pending" }));
}
const milestoneDue = (o, m) => ORDER_STAGES.indexOf(o.status) >= ORDER_STAGES.indexOf(m.trigger);

async function adminLink(o, request, env) {
  const who = o.createdBy;
  return `${new URL(request.url).origin}/rfq-status?email=${encodeURIComponent(who)}&id=${o.id}&sig=${await rfqSig(who, o.id, env)}`;
}

// Buyer: post a message on one of the company's requests
async function buyerMessage({ id, text }, me, env, request) {
  text = str(text, 1000);
  if (text.length < 2) return [{ error: "Write a message first." }, 400];
  const orders = await loadOrders(me, env), o = orders.find(x => x.id === id);
  if (!o) return [{ error: "Request not found." }, 404];
  (o.thread = o.thread || []).push({ from: "buyer", name: me.name, text, at: new Date().toISOString() });
  o.thread = o.thread.slice(-200);
  await saveOrders(me, orders, env);
  try {
    await sendMail(env, { to: env.ADMIN_EMAIL, reply_to: me.email, subject: `Message on ${o.id} from ${me.name}`,
      html: `<p><b>${escapeHtml(me.name)}</b> (${escapeHtml(me.email)}) wrote on <b>${escapeHtml(o.id)}</b>:</p>
        <p style="white-space:pre-wrap">${escapeHtml(text)}</p><p>Reply from the admin dashboard → Buyer Requests.</p>` });
  } catch {}
  return [{ message: "Message sent.", order: publicOrder(o) }, 200];
}

// Buyer: artwork for the packaging – submit, approve the plant's proof, or ask for changes
async function buyerArtwork({ id, action, url, note }, me, env, request) {
  const orders = await loadOrders(me, env), o = orders.find(x => x.id === id);
  if (!o || (o.kind || "rfq") !== "rfq") return [{ error: "Order not found." }, 404];
  if (!ARTWORK_OPEN.includes(o.status)) return [{ error: "Artwork can be shared after the quote is accepted and before QC release." }, 400];
  note = str(note, 500);
  const now = new Date().toISOString(), list = (o.artwork = o.artwork || []);
  if (action === "submit") {
    url = str(url, 500);
    if (!/^https:\/\//.test(url)) return [{ error: "Paste a https:// link to the artwork file (Drive, WorkDrive, Dropbox…)." }, 400];
    if (o.artworkStatus === "Proof sent") return [{ error: "Please approve the proof or ask for changes first." }, 400];
    list.push({ type: "artwork", version: list.filter(a => a.type === "artwork").length + 1, url, note, by: me.name, at: now });
    o.artworkStatus = "Artwork received";
  } else if (action === "approve" || action === "changes") {
    if (o.artworkStatus !== "Proof sent") return [{ error: "There is no proof waiting for your review." }, 400];
    if (action === "changes" && note.length < 3) return [{ error: "Describe the changes you need." }, 400];
    list.push({ type: action === "approve" ? "approval" : "changes", note, by: me.name, at: now });
    o.artworkStatus = action === "approve" ? "Approved" : "Changes requested";
  } else return [{ error: "Invalid action." }, 400];
  await saveOrders(me, orders, env);
  try {
    await sendMail(env, { to: env.ADMIN_EMAIL, reply_to: me.email, subject: `${o.id}: artwork – ${o.artworkStatus}`,
      html: `<p><b>${escapeHtml(me.name)}</b>: artwork for <b>${escapeHtml(o.id)}</b> is now <b>${escapeHtml(o.artworkStatus)}</b>.</p>
        ${url && action === "submit" ? `<p><a href="${escapeHtml(url)}">Open artwork</a></p>` : ""}${note ? `<p>${escapeHtml(note)}</p>` : ""}
        <p><a href="${await adminLink(o, request, env)}">Open the order</a></p>` });
  } catch {}
  return [{ message: { "Artwork received": "Artwork sent. The plant will share a print proof for your approval.",
                       Approved: "Proof approved – packaging goes to print.", "Changes requested": "Change request sent." }[o.artworkStatus],
            order: publicOrder(o) }, 200];
}

// Admin: reply on a request thread
async function adminMessage({ key, id, text }, admin, env) {
  text = str(text, 1000);
  if (text.length < 2) return [{ error: "Write a message first." }, 400];
  const { o, save } = await findOrder(key, String(id || ""), env);
  if (!o) return [{ error: "Request not found." }, 404];
  (o.thread = o.thread || []).push({ from: "admin", name: "JollyRx team", by: admin, text, at: new Date().toISOString() });
  o.thread = o.thread.slice(-200);
  await save();
  try {
    await sendMail(env, { to: o.createdBy, subject: `New message on ${o.id}`,
      html: `<p>The JollyRx team wrote about <b>${escapeHtml(o.id)}</b>:</p><p style="white-space:pre-wrap">${escapeHtml(text)}</p><p>Log in and open it under Track to reply.</p>` });
  } catch {}
  return [{ message: "Reply sent.", order: { ...o, kind: o.kind || "rfq" } }, 200];
}

// Admin: share a print proof of the buyer's artwork
async function adminProof({ key, id, url, note }, admin, env) {
  url = str(url, 500); note = str(note, 500);
  if (!/^https:\/\//.test(url)) return [{ error: "Paste a https:// link to the proof." }, 400];
  const { o, save } = await findOrder(key, String(id || ""), env);
  if (!o) return [{ error: "Request not found." }, 404];
  if (!["Artwork received", "Changes requested"].includes(o.artworkStatus)) return [{ error: "No artwork is waiting for a proof." }, 400];
  o.artwork.push({ type: "proof", version: o.artwork.filter(a => a.type === "proof").length + 1, url, note, by: "JollyRx team", at: new Date().toISOString() });
  o.artworkStatus = "Proof sent";
  await save();
  try {
    await sendMail(env, { to: o.createdBy, subject: `${o.id}: print proof ready for approval`,
      html: `<p>The print proof for <b>${escapeHtml(o.id)}</b> is ready. Log in and open it under Track to approve it or ask for changes.</p>${note ? `<p>${escapeHtml(note)}</p>` : ""}` });
  } catch {}
  return [{ message: "Proof sent to the buyer.", order: { ...o, kind: o.kind || "rfq" } }, 200];
}

// Admin: raise an invoice for a payment milestone, or mark it paid
async function adminMilestone({ key, id, index, status, invoice_url }, admin, env) {
  const { o, save } = await findOrder(key, String(id || ""), env);
  const m = o && o.po && (o.po.milestones || [])[Number(index)];
  if (!m) return [{ error: "Milestone not found." }, 404];
  if (!["pending", "invoiced", "paid"].includes(status)) return [{ error: "Invalid status." }, 400];
  if (status !== "pending" && !milestoneDue(o, m)) return [{ error: `This milestone falls due at “${m.trigger}”.` }, 400];
  if (status === "invoiced") {
    const url = str(invoice_url, 500);
    if (url && !/^https:\/\//.test(url)) return [{ error: "The invoice link must start with https://" }, 400];
    m.invoiceUrl = url; m.invoicedAt = new Date().toISOString();
  }
  if (status === "paid") m.paidAt = new Date().toISOString();
  m.status = status;
  await save();
  if (status !== "pending") {
    try {
      await sendMail(env, { to: o.createdBy, subject: `${o.id}: ${m.label} – ${status === "paid" ? "payment received" : "invoice raised"}`,
        html: `<p>${status === "paid" ? "We received your payment" : "An invoice was raised"} for <b>${escapeHtml(m.label)}</b> (${m.pct}% – ${escapeHtml(o.po.currency)} ${m.amount.toLocaleString("en-US")}) on order ${escapeHtml(o.id)} / PO ${escapeHtml(o.po.number)}.</p>
          ${m.invoiceUrl && status === "invoiced" ? `<p><a href="${escapeHtml(m.invoiceUrl)}">Open invoice</a></p>` : ""}` });
    } catch {}
  }
  return [{ message: `${m.label}: ${status}.`, order: { ...o, kind: o.kind || "rfq" } }, 200];
}

/* ---------- Admin approval ---------- */
const approveSig = (email, env) => hmacKey(env.JWT_SECRET).then(k =>
  crypto.subtle.sign("HMAC", k, enc.encode("approve:" + email))).then(b64url);

async function emailApprovalRequest(u, origin, env) {
  const link = `${origin}/approve?email=${encodeURIComponent(u.email)}&sig=${await approveSig(u.email, env)}`;
  await sendMail(env, {
    to: env.ADMIN_EMAIL,
    subject: `Approval needed – new buyer ${u.email}`,
    html: `<h2>New buyer registration</h2>
      <p><b>Name:</b> ${escapeHtml(u.name)}</p>
      <p><b>Email:</b> ${escapeHtml(u.email)}</p>
      <p><b>Phone:</b> ${u.phone ? `<a href="tel:${escapeHtml(u.phone.replace(/[^\d+]/g, ""))}">${escapeHtml(u.phone)}</a>` : "—"}</p>
      <p><b>Company:</b> ${escapeHtml(u.company || "—")}</p>
      <p><a href="${link}">Review and approve this buyer</a></p>
      <p>If you do not approve, the buyer cannot log in or send RFQs.</p>`
  });
}

// GET shows a confirm button (so email link-scanners cannot approve by prefetching); POST approves.
async function approvePage(request, env) {
  const page = (title, body) => new Response(
    `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
     <body style="font-family:system-ui;max-width:440px;margin:80px auto;padding:0 20px;color:#14304a">
     <h2>${title}</h2>${body}</body>`, { headers: { "Content-Type": "text/html; charset=utf-8" } });

  let email, sig;
  if (request.method === "POST") {
    const f = await request.formData(); email = f.get("email"); sig = f.get("sig");
  } else {
    const q = new URL(request.url).searchParams; email = q.get("email"); sig = q.get("sig");
  }
  email = String(email || "").toLowerCase(); sig = String(sig || "");
  if (!email || !timingSafeEqual(sig, await approveSig(email, env))) return page("Invalid link", "<p>This approval link is not valid.</p>");

  const raw = await env.USERS.get("user:" + email);
  if (!raw) return page("Not found", "<p>No such buyer account.</p>");
  const u = JSON.parse(raw);

  if (request.method !== "POST") {
    if (u.status === "approved") return page("Already approved", `<p>${escapeHtml(u.email)} is already approved.</p>`);
    return page("Approve buyer?", `<p><b>${escapeHtml(u.name)}</b><br>${escapeHtml(u.email)}</p>
      <form method="POST"><input type="hidden" name="email" value="${escapeHtml(email)}">
      <input type="hidden" name="sig" value="${escapeHtml(sig)}">
      <button style="background:#0b3a5e;color:#fff;border:0;padding:12px 22px;border-radius:6px;font-size:15px;cursor:pointer">Approve</button></form>`);
  }

  u.status = "approved";
  await env.USERS.put("user:" + email, JSON.stringify(u));
  try {
    await sendMail(env, { to: u.email, subject: "Your JollyRx account is approved",
      html: `<p>Hi ${escapeHtml(u.name)},</p><p>Your buyer account has been approved. You can now log in and request quotes.</p>` });
  } catch {}
  return page("Approved ✓", `<p>${escapeHtml(u.email)} can now log in. They have been notified by email.</p>`);
}

/* ---------- RFQ (one or many products in one request) ---------- */
async function rfq(body, request, env) {
  const me = await authUser(request, env);
  if (!me) return [{ error: "Please log in to request a quote." }, 401];

  const buyer = str(body.buyer_name, 100);
  const items = Array.isArray(body.items) ? body.items.slice(0, 10)
              : [{ masked_node_id: body.masked_node_id, target_qty: body.target_qty }];
  const market = MARKETS.includes(body.market) ? body.market : "";
  const deliveryBy = /^\d{4}-\d{2}-\d{2}$/.test(body.delivery_by || "") ? body.delivery_by : "";
  const docs = (Array.isArray(body.docs) ? body.docs : []).filter(d => DOCS.includes(d));
  const notes = str(body.notes, 500);
  if (!buyer || !items.length) return [{ error: "Invalid RFQ details." }, 400];
  const NODE_MOQ = await nodeMoqs(env);
  for (const it of items) {
    const moq = NODE_MOQ[it.masked_node_id], qty = Number(it.target_qty);
    if (!moq || !Number.isFinite(qty) || qty < 1) return [{ error: "Invalid RFQ details." }, 400];
    // Below MOQ is allowed only when the buyer explicitly asks for an exception
    if (qty < moq && body.below_moq_ok !== true)
      return [{ error: `${it.masked_node_id}: minimum order is ${moq.toLocaleString("en-IN")}. Tick “request below MOQ” to ask for an exception.` }, 400];
  }

  const origin = new URL(request.url).origin, now = new Date().toISOString();
  const orders = await loadOrders(me, env);
  const ids = [];
  for (const it of items) {
    const id = newId("rfq"), qty = Number(it.target_qty), belowMoq = qty < NODE_MOQ[it.masked_node_id];
    // Email comes from the verified login, never from the client
    const record = { rfq_id: id, buyer_name: buyer, email: me.email, company: me.company || "",
                     target_qty: qty, masked_node_id: it.masked_node_id, below_moq: belowMoq,
                     market, delivery_by: deliveryBy, documents: docs.join(", "), notes };
    // 1) Log into the Plant Vault (and Zoho Creator), mapped to the Node ID
    try { await logRfq(record, env); }
    catch { if (!ids.length) return [{ error: "Could not log the inquiry. Please try again." }, 502]; break; }
    // 2) Save to the company's order history
    orders.unshift({ id, kind: "rfq", node: it.masked_node_id, qty, belowMoq, buyer_name: buyer, createdBy: me.email,
                     market, deliveryBy, docs, notes, status: "Submitted", created: now,
                     history: [{ status: "Submitted", at: now, note: belowMoq ? "Below-MOQ quantity requested – subject to approval / surcharge." : "" }] });
    // 3) Email the admin (a failure here does not fail the RFQ)
    try { await emailAdmin(record, origin, env); } catch {}
    ids.push(id);
  }
  await saveOrders(me, orders, env);
  return [{ ok: true, id: ids[0], ids }, 200];
}

/* Quick RFQ: the storefront popup (Zoho Commerce custom code or js/catalog.js) with just
   Buyer Name, Email and Target Quantity for one Node ID. No account needed; protected by the CAPTCHA. */
async function quickRfq(body, request, env) {
  const buyer = str(body.buyer_name, 100), email = str(body.email, 200).toLowerCase();
  const node = str(body.masked_node_id, 20).toUpperCase(), qty = Math.floor(Number(body.target_qty));
  if (!buyer) return [{ error: "Enter your name." }, 400];
  if (!/^\S+@\S+\.\S+$/.test(email)) return [{ error: "Enter a valid email." }, 400];
  const moq = (await nodeMoqs(env))[node];
  if (!moq) return [{ error: "Unknown product." }, 400];
  if (!Number.isFinite(qty) || qty < 1) return [{ error: "Enter a target quantity." }, 400];
  const phone = str(body.phone, 20).replace(/[^\d+\s().-]/g, "");
  const record = { rfq_id: newId("rfq"), buyer_name: buyer, email, phone, company: str(body.company, 120),
                   target_qty: qty, masked_node_id: node, below_moq: qty < moq,
                   market: "", delivery_by: "", documents: "", notes: [phone ? "Phone: " + phone : "", str(body.notes, 450)].filter(Boolean).join(" | ") };
  try { await logRfq(record, env); } catch { return [{ error: "Could not log the inquiry. Please try again." }, 502]; }
  try { await emailAdmin(record, new URL(request.url).origin, env); } catch {}
  return [{ ok: true, id: record.rfq_id,
            message: `Thanks ${buyer}. Your request for ${node} is logged (ref ${record.rfq_id}). We'll reply to ${email}.` }, 200];
}

/* Buyer actions on a quote: accept (NDA), decline, counter-offer, and team approval */
async function respondQuote(body, me, env, request) {
  const { id, decision } = body;
  const orders = await loadOrders(me, env);
  const o = orders.find(x => x.id === id);
  if (!o || (o.kind || "rfq") !== "rfq") return [{ error: "RFQ not found." }, 404];
  const now = new Date().toISOString(), push = (status, note) => { o.status = status; o.history.push({ status, at: now, note }); };
  const c = await getCompany(me.companyId, env);
  let adminNote = "";

  if (decision === "counter") {
    if (o.status !== "Quoted") return [{ error: "You can only negotiate a quote that is open." }, 400];
    const price = Number(body.target_price);
    if (!(price > 0)) return [{ error: "Enter your target unit price." }, 400];
    (o.counters = o.counters || []).push({ price, leadTime: str(body.lead_time, 60), message: str(body.message, 300), at: now, by: me.name });
    push("Negotiating", `Counter-offer: ${o.quote.currency} ${price}/unit${body.lead_time ? ", " + str(body.lead_time, 60) : ""}`);
    adminNote = `sent a counter-offer of ${o.quote.currency} ${price}/unit`;
  } else if (decision === "accept") {
    if (o.status !== "Quoted") return [{ error: "Only an open quote can be accepted." }, 400];
    if (quoteExpired(o)) return [{ error: "This quote has expired. Ask for a revised quote." }, 400];
    if (body.nda !== true) return [{ error: "Please accept the NDA to continue." }, 400];
    o.ndaAcceptedAt = now;
    const value = quoteValue(o);
    if ((me.role || "owner") === "buyer" && c && c.limit > 0 && value > c.limit) {
      o.approval = { requestedBy: me.name, email: me.email, value, at: now };
      push("Awaiting approval", `Value ${o.quote.currency} ${value.toLocaleString("en-US")} is above your company's limit – sent for approval.`);
      for (const em of c.members) {
        const u = await getUser(em, env);
        if (u && ["owner", "approver"].includes(u.role)) {
          try { await sendMail(env, { to: em, subject: `Approval needed: ${o.id}`, html: `<p>${escapeHtml(me.name)} wants to accept quote ${escapeHtml(o.id)} worth ${escapeHtml(o.quote.currency)} ${value.toLocaleString("en-US")}. Log in to JollyRx and open it under Track to approve.</p>` }); } catch {}
        }
      }
    } else {
      o.acceptedBy = me.name;
      push("Accepted", "Quote accepted by " + me.name + ". NDA accepted.");
      adminNote = "accepted the quote (NDA accepted) – share plant details and expect a PO";
    }
  } else if (decision === "approve" || decision === "reject-approval") {
    if (o.status !== "Awaiting approval") return [{ error: "Nothing to approve." }, 400];
    if (!["owner", "approver"].includes(me.role || "owner")) return [{ error: "Only an approver or the account owner can do this." }, 403];
    if (decision === "approve") { o.acceptedBy = o.approval.requestedBy; push("Accepted", "Approved by " + me.name + ". NDA accepted."); adminNote = "accepted the quote after internal approval"; }
    else push("Quoted", "Approval rejected by " + me.name + (body.reason ? ": " + str(body.reason, 200) : ""));
  } else if (decision === "decline") {
    if (!["Quoted", "Negotiating"].includes(o.status)) return [{ error: "Only an open quote can be declined." }, 400];
    push("Declined", str(body.reason, 300));
    adminNote = "declined the quote";
  } else return [{ error: "Invalid decision." }, 400];

  await saveOrders(me, orders, env);
  if (adminNote) {
    try {
      const who = o.createdBy || me.email;
      const link = `${new URL(request.url).origin}/rfq-status?email=${encodeURIComponent(who)}&id=${o.id}&sig=${await rfqSig(who, o.id, env)}`;
      await sendMail(env, { to: env.ADMIN_EMAIL, reply_to: me.email, subject: `${o.id}: ${me.name} ${adminNote.split(" (")[0].split(" –")[0]}`,
        html: `<p><b>${escapeHtml(me.name)}</b> (${escapeHtml(me.email)}) ${escapeHtml(adminNote)} for ${escapeHtml(o.id)} (${escapeHtml(o.node)}, ${escapeHtml(o.qty)} units).</p>
          ${o.history.at(-1).note ? `<p>${escapeHtml(o.history.at(-1).note)}</p>` : ""}<p><a href="${link}">Open this RFQ</a></p>` });
    } catch {}
  }
  return [{ message: { Negotiating: "Counter-offer sent. You'll be emailed when the revised quote arrives.",
                       "Awaiting approval": "Sent to your company's approver – the quote is above your approval limit.",
                       Accepted: "Quote accepted. Next step: create a purchase order.", Declined: "Quote declined.",
                       Quoted: "Approval rejected – the quote is open again." }[o.status], order: publicOrder(o) }, 200];
}

/* Accepted quote → purchase order */
async function createPO({ id, number, terms, address, billing, plan }, me, env, request) {
  const orders = await loadOrders(me, env);
  const o = orders.find(x => x.id === id);
  if (!o || o.status !== "Accepted") return [{ error: "A purchase order can only be raised on an accepted quote." }, 400];
  number = str(number, 40); address = str(address, 300);
  if (!number) return [{ error: "Enter your PO number." }, 400];
  if (!PAY_TERMS.includes(terms)) return [{ error: "Choose payment terms." }, 400];
  if (address.length < 10) return [{ error: "Enter the full delivery address." }, 400];
  const now = new Date().toISOString();
  o.po = { number, terms, address, billing: str(billing, 120), at: now, by: me.name, value: quoteValue(o), currency: o.quote.currency,
           milestones: milestonePlan(plan === "30-40-30" ? plan : "standard", terms, quoteValue(o)) };
  o.status = "PO issued";
  o.history.push({ status: "PO issued", at: now, note: `PO ${number} · ${terms}` });
  await saveOrders(me, orders, env);
  try {
    const who = o.createdBy || me.email;
    const link = `${new URL(request.url).origin}/rfq-status?email=${encodeURIComponent(who)}&id=${o.id}&sig=${await rfqSig(who, o.id, env)}`;
    await sendMail(env, { to: env.ADMIN_EMAIL, reply_to: me.email, subject: `Purchase order ${number} for ${o.id}`,
      html: `<h2>Purchase order received</h2><p><b>${escapeHtml(o.id)}</b> – ${escapeHtml(o.node)}, ${escapeHtml(o.qty)} units</p>
        <p><b>PO:</b> ${escapeHtml(number)}<br><b>Value:</b> ${escapeHtml(o.quote.currency)} ${quoteValue(o).toLocaleString("en-US")}<br><b>Terms:</b> ${escapeHtml(terms)}<br>
        <b>Ship to:</b> ${escapeHtml(address)}<br><b>Bill to:</b> ${escapeHtml(o.po.billing || "—")}</p><p><a href="${link}">Update production status</a></p>` });
  } catch {}
  return [{ message: `PO ${number} sent. Production updates will appear here.`, order: publicOrder(o) }, 200];
}

async function emailAdmin(r, origin, env) {
  const e = escapeHtml;
  const link = `${origin}/rfq-status?email=${encodeURIComponent(r.email)}&id=${r.rfq_id}&sig=${await rfqSig(r.email, r.rfq_id, env)}`;
  await sendMail(env, {
    to: env.ADMIN_EMAIL,
    reply_to: r.email,
    subject: `New RFQ ${r.rfq_id} – ${r.masked_node_id} (${r.target_qty} units)${r.below_moq ? " – BELOW MOQ" : ""}`,
    html: `<h2>New RFQ received</h2>
      <p><b>RFQ ID:</b> ${e(r.rfq_id)}</p>
      <p><a href="${link}">Update this RFQ's status</a></p>
      <p><b>Node:</b> ${e(r.masked_node_id)}</p>
      <p><b>Buyer:</b> ${e(r.buyer_name)}</p>
      <p><b>Email:</b> ${e(r.email)}</p>
      ${r.phone ? `<p><b>Phone:</b> <a href="tel:${e(r.phone.replace(/[^0-9+]/g, ""))}">${e(r.phone)}</a></p>` : ""}
      <p><b>Company:</b> ${e(r.company || "—")}</p>
      <p><b>Target quantity:</b> ${e(r.target_qty)}${r.below_moq ? " <b style='color:#b3261e'>(below MOQ – exception requested)</b>" : ""}</p>
      <p><b>Target market:</b> ${e(r.market || "—")} &nbsp; <b>Delivery by:</b> ${e(r.delivery_by || "—")}</p>
      <p><b>Documents requested:</b> ${e(r.documents || "—")}</p>
      ${r.notes ? `<p><b>Notes:</b> ${e(r.notes)}</p>` : ""}
      <p>The inquiry has been logged in the Plant Vault${env.CREATOR_URL ? " and Zoho Creator" : ""}, mapped to ${e(r.masked_node_id)}.</p>`
  });
}

async function sendMail(env, { to, subject, html, reply_to }) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.FROM_EMAIL, to: [to], subject, html, ...(reply_to ? { reply_to } : {}) })
  });
  if (!res.ok) throw new Error("email failed");
}

/* ---------- JWT (HS256) ---------- */
async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
const b64url = buf => b64(buf).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = s => unb64(s.replace(/-/g, "+").replace(/_/g, "/"));

async function signJWT(payload, secret) {
  const head = b64url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64url(enc.encode(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 7 * 86400 })));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(head + "." + body));
  return `${head}.${body}.${b64url(sig)}`;
}

async function verifyJWT(token, secret) {
  const parts = (token || "").split(".");
  if (parts.length !== 3) return null;
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), unb64url(parts[2]), enc.encode(parts[0] + "." + parts[1]));
  if (!ok) return null;
  const p = JSON.parse(new TextDecoder().decode(unb64url(parts[1])));
  return p.exp > Date.now() / 1000 ? p : null;
}

/* ---------- helpers ---------- */
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
