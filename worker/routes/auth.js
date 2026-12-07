import { b64url, pbkdf2, signJWT } from "../lib/crypto.js";
import { sendMail } from "../lib/mail.js";
import { getCompany, saveCompany } from "../lib/store.js";
import { b64, escapeHtml, timingSafeEqual, unb64 } from "../lib/util.js";
import { emailApprovalRequest } from "./approve.js";

export async function register({ name, email, password, company, phone }, request, env) {
  email = String(email || "")
    .trim()
    .toLowerCase();
  name = String(name || "")
    .trim()
    .slice(0, 100);
  if (!name || !/^\S+@\S+\.\S+$/.test(email) || String(password || "").length < 8)
    return [{ error: "Name, valid email and an 8+ character password are required." }, 400];
  phone = String(phone || "")
    .trim()
    .slice(0, 20);
  if (!/^\+?[\d\s().-]{7,20}$/.test(phone) || phone.replace(/\D/g, "").length < 7)
    return [
      { error: "Enter a valid phone number (with country code, e.g. +91 98765 43210)." },
      400
    ];
  if (await env.USERS.get("user:" + email)) return [{ error: "Account already exists." }, 409];

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt);
  const user = {
    name,
    email,
    phone,
    company: String(company || "")
      .trim()
      .slice(0, 120),
    salt: b64(salt),
    hash: b64(hash),
    status: "pending",
    createdAt: new Date().toISOString()
  };

  const inv = JSON.parse((await env.USERS.get("invite:" + email)) || "null");
  const invCo = inv && (await getCompany(inv.companyId, env));
  if (invCo) {
    Object.assign(user, {
      companyId: invCo.id,
      role: inv.role,
      company: invCo.name,
      status: "approved"
    });
    invCo.members.push(email);
    invCo.invites = (invCo.invites || []).filter((i) => i.email !== email);
    await saveCompany(invCo, env);
    await env.USERS.put("user:" + email, JSON.stringify(user));
    await env.USERS.delete("invite:" + email);
    try {
      await sendMail(env, {
        to: env.ADMIN_EMAIL,
        subject: `${email} joined ${invCo.name}`,
        html: `<p>${escapeHtml(name)} joined <b>${escapeHtml(invCo.name)}</b>
          as ${escapeHtml(inv.role)} (invited by ${escapeHtml(inv.invitedBy)}).</p>`
      });
    } catch {}
    return [
      {
        token: await signJWT({ email, name }, env.JWT_SECRET),
        user: { name, email, role: inv.role },
        joined: true,
        message: `Welcome! You joined ${invCo.name}.`
      },
      201
    ];
  }

  const co = {
    id: "co_" + b64url(crypto.getRandomValues(new Uint8Array(8))),
    name: user.company || name + "'s company",
    owner: email,
    members: [email],
    invites: [],
    limit: 0
  };
  Object.assign(user, { companyId: co.id, role: "owner" });
  await saveCompany(co, env);
  await env.USERS.put("user:" + email, JSON.stringify(user));

  try {
    await emailApprovalRequest(
      {
        name,
        email,
        phone,
        company: String(company || "")
          .trim()
          .slice(0, 120)
      },
      new URL(request.url).origin,
      env
    );
  } catch {}
  return [
    {
      pending: true,
      message:
        "Registered. Your account is awaiting admin approval – you will be emailed once approved."
    },
    201
  ];
}

export async function checkLogin(email, password, env) {
  email = String(email || "")
    .trim()
    .toLowerCase();
  const raw = await env.USERS.get("user:" + email);
  const bad = { error: [{ error: "Invalid email or password." }, 401] };
  if (!raw) return bad;
  const u = JSON.parse(raw);
  const hash = await pbkdf2(String(password || ""), unb64(u.salt));
  if (!timingSafeEqual(b64(hash), u.hash)) return bad;
  if (u.status === "rejected")
    return { error: [{ error: "This account is not active. Please contact JollyRx." }, 403] };
  if (u.status !== "approved")
    return { error: [{ error: "Your account is awaiting admin approval." }, 403] };
  return { user: u };
}

export async function login({ email, password }, env) {
  const { user: u, error } = await checkLogin(email, password, env);
  if (error) return error;
  email = u.email;
  return [
    {
      token: await signJWT({ email, name: u.name }, env.JWT_SECRET),
      user: { name: u.name, email, role: u.role || "owner" }
    },
    200
  ];
}
