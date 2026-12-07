import { b64url, enc, hmacKey } from "./crypto.js";
import { timingSafeEqual } from "./util.js";

export const CAPTCHA_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CAPTCHA_TTL = 300;

export async function captchaSig(nonce, exp, answer, env) {
  const sig = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(env.JWT_SECRET),
    enc.encode(`captcha:${nonce}:${exp}:${String(answer).trim().toUpperCase()}`)
  );
  return b64url(sig);
}

export async function newCaptcha(env) {
  const rnd = crypto.getRandomValues(new Uint8Array(5));
  const code = Array.from(rnd, (b) => CAPTCHA_CHARS[b % CAPTCHA_CHARS.length]).join("");
  const nonce = b64url(crypto.getRandomValues(new Uint8Array(12)));
  const exp = Math.floor(Date.now() / 1000) + CAPTCHA_TTL;
  return {
    token: `${nonce}.${exp}.${await captchaSig(nonce, exp, code, env)}`,
    svg: captchaSvg(code)
  };
}

export async function verifyCaptcha(token, answer, env) {
  const [nonce, exp, sig] = String(token || "").split(".");
  if (!nonce || !exp || !sig || !answer || Number(exp) < Date.now() / 1000) return false;
  const used = "cap:" + nonce;
  if (await env.USERS.get(used)) return false;
  await env.USERS.put(used, "1", { expirationTtl: CAPTCHA_TTL + 60 });
  return timingSafeEqual(sig, await captchaSig(nonce, exp, answer, env));
}

export function captchaSvg(code) {
  const r = (a, b) => a + Math.random() * (b - a);
  let s =
    `<svg xmlns="http://www.w3.org/2000/svg" width="170" height="54" viewBox="0 0 170 54">` +
    `<rect width="170" height="54" fill="#eef3f6"/>`;
  for (let i = 0; i < 6; i++)
    s +=
      `<line x1="${r(0, 170)}" y1="${r(0, 54)}" x2="${r(0, 170)}" y2="${r(0, 54)}" ` +
      `stroke="#8fb0c2" stroke-width="${r(1, 2)}"/>`;
  [...code].forEach((c, i) => {
    const x = 18 + i * 29 + r(-3, 3),
      y = 37 + r(-5, 5);
    s +=
      `<text x="${x}" y="${y}" font-family="Georgia,serif" font-size="${r(26, 32)}" ` +
      `font-weight="700" fill="#0b3a5e" transform="rotate(${r(-22, 22)} ${x} ${y})">${c}</text>`;
  });
  for (let i = 0; i < 25; i++)
    s += `<circle cx="${r(0, 170)}" cy="${r(0, 54)}" r="1.2" fill="#5d8aa3"/>`;
  return s + "</svg>";
}
