import { b64url, enc, hmacKey, pbkdf2 } from "../lib/crypto.js";
import { sendMail } from "../lib/mail.js";
import { b64, escapeHtml, timingSafeEqual } from "../lib/util.js";

export const OTP_TTL = 600,
  OTP_TRIES = 5;
export const otpHash = async (email, code, env) =>
  b64url(
    await crypto.subtle.sign(
      "HMAC",
      await hmacKey(env.JWT_SECRET),
      enc.encode(`otp:${email}:${code}`)
    )
  );

export async function forgotPassword({ email }, env) {
  email = String(email || "")
    .trim()
    .toLowerCase();
  const generic = [
    {
      ok: true,
      message:
        "If that email is registered, a 6-digit code has been sent to it. " +
        "It is valid for 10 minutes."
    },
    200
  ];
  if (!/^\S+@\S+\.\S+$/.test(email)) return [{ error: "Please enter a valid email." }, 400];
  if (await env.USERS.get("otpcd:" + email))
    return [
      { error: "A code was just sent. Please wait a minute before asking for another." },
      429
    ];
  await env.USERS.put("otpcd:" + email, "1", { expirationTtl: 60 });

  const raw = await env.USERS.get("user:" + email);
  if (!raw) return generic;
  const u = JSON.parse(raw);

  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1000000;
  const code = String(n).padStart(6, "0");
  const exp = Math.floor(Date.now() / 1000) + OTP_TTL;
  await env.USERS.put(
    "otp:" + email,
    JSON.stringify({ hash: await otpHash(email, code, env), tries: 0, exp }),
    { expirationTtl: OTP_TTL }
  );

  await sendMail(env, {
    to: email,
    subject: `${code} is your JollyRx password reset code`,
    html: `<p>Hi ${escapeHtml(u.name)},</p>
      <p>Your JollyRx password reset code is:</p>
      <p style="font-size:30px;font-weight:700;letter-spacing:8px;color:#0b3a5e">${code}</p>
      <p>It expires in 10 minutes. If you did not ask for this, ignore this email –
        your password stays the same.</p>`
  });
  return generic;
}

export async function resetPassword({ email, otp, password }, env) {
  email = String(email || "")
    .trim()
    .toLowerCase();
  if (String(password || "").length < 8)
    return [{ error: "New password must be at least 8 characters." }, 400];
  const bad = [{ error: "Invalid or expired code. Request a new one." }, 400];

  const raw = await env.USERS.get("otp:" + email);
  if (!raw) return bad;
  const rec = JSON.parse(raw);
  const left = rec.exp - Math.floor(Date.now() / 1000);
  if (left <= 0 || rec.tries >= OTP_TRIES) {
    await env.USERS.delete("otp:" + email);
    return bad;
  }

  if (!timingSafeEqual(rec.hash, await otpHash(email, String(otp || "").trim(), env))) {
    rec.tries++;
    await env.USERS.put("otp:" + email, JSON.stringify(rec), { expirationTtl: Math.max(60, left) });
    const remaining = OTP_TRIES - rec.tries;
    return [
      {
        error:
          remaining > 0
            ? `Wrong code. ${remaining} attempt(s) left.`
            : "Too many wrong attempts. Request a new code."
      },
      400
    ];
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
    await sendMail(env, {
      to: email,
      subject: "Your JollyRx password was changed",
      html: `<p>Hi ${escapeHtml(u.name)},</p>
        <p>Your password was just reset.
        If this wasn't you, contact the JollyRx admin immediately.</p>`
    });
  } catch {}
  return [
    {
      ok: true,
      message:
        u.status === "approved"
          ? "Password updated. You can log in now."
          : "Password updated. You can log in once the admin approves your account."
    },
    200
  ];
}
