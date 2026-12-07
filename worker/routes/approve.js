import { b64url, enc, hmacKey } from "../lib/crypto.js";
import { sendMail } from "../lib/mail.js";
import { telLink } from "../lib/notify.js";
import { BUTTON_STYLE, escapeHtml, timingSafeEqual } from "../lib/util.js";

export const approveSig = (email, env) =>
  hmacKey(env.JWT_SECRET)
    .then((k) => crypto.subtle.sign("HMAC", k, enc.encode("approve:" + email)))
    .then(b64url);

export async function emailApprovalRequest(u, origin, env) {
  const sig = await approveSig(u.email, env);
  const link = `${origin}/approve?email=${encodeURIComponent(u.email)}&sig=${sig}`;
  await sendMail(env, {
    to: env.ADMIN_EMAIL,
    subject: `Approval needed – new buyer ${u.email}`,
    html: `<h2>New buyer registration</h2>
      <p><b>Name:</b> ${escapeHtml(u.name)}</p>
      <p><b>Email:</b> ${escapeHtml(u.email)}</p>
      <p><b>Phone:</b> ${u.phone ? telLink(u.phone) : "—"}</p>
      <p><b>Company:</b> ${escapeHtml(u.company || "—")}</p>
      <p><a href="${link}">Review and approve this buyer</a></p>
      <p>If you do not approve, the buyer cannot log in or send RFQs.</p>`
  });
}

export async function approvePage(request, env) {
  const page = (title, body) =>
    new Response(
      `<!DOCTYPE html><meta charset="utf-8">
     <meta name="viewport" content="width=device-width,initial-scale=1">
     <body style="font-family:system-ui;max-width:440px;margin:80px auto;
       padding:0 20px;color:#14304a">
     <h2>${title}</h2>${body}</body>`,
      { headers: { "Content-Type": "text/html; charset=utf-8" } }
    );

  let email, sig;
  if (request.method === "POST") {
    const f = await request.formData();
    email = f.get("email");
    sig = f.get("sig");
  } else {
    const q = new URL(request.url).searchParams;
    email = q.get("email");
    sig = q.get("sig");
  }
  email = String(email || "").toLowerCase();
  sig = String(sig || "");
  if (!email || !timingSafeEqual(sig, await approveSig(email, env)))
    return page("Invalid link", "<p>This approval link is not valid.</p>");

  const raw = await env.USERS.get("user:" + email);
  if (!raw) return page("Not found", "<p>No such buyer account.</p>");
  const u = JSON.parse(raw);

  if (request.method !== "POST") {
    if (u.status === "approved")
      return page("Already approved", `<p>${escapeHtml(u.email)} is already approved.</p>`);
    return page(
      "Approve buyer?",
      `<p><b>${escapeHtml(u.name)}</b><br>${escapeHtml(u.email)}</p>
      <form method="POST"><input type="hidden" name="email" value="${escapeHtml(email)}">
      <input type="hidden" name="sig" value="${escapeHtml(sig)}">
      <button style="${BUTTON_STYLE}">Approve</button></form>`
    );
  }

  u.status = "approved";
  await env.USERS.put("user:" + email, JSON.stringify(u));
  try {
    await sendMail(env, {
      to: u.email,
      subject: "Your JollyRx account is approved",
      html: `<p>Hi ${escapeHtml(u.name)},</p>
        <p>Your buyer account has been approved.
        You can now log in and request quotes.</p>`
    });
  } catch {}
  return page(
    "Approved ✓",
    `<p>${escapeHtml(u.email)} can now log in. They have been notified by email.</p>`
  );
}
