import { b64, unb64 } from "./util.js";

export const enc = new TextEncoder();

export async function pbkdf2(password, salt) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [
    "deriveBits"
  ]);
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations: 100000 },
      key,
      256
    )
  );
}

export async function hmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}
export const b64url = (buf) => b64(buf).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64url = (s) => unb64(s.replace(/-/g, "+").replace(/_/g, "/"));

export async function signJWT(payload, secret) {
  const head = b64url(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64url(
    enc.encode(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 7 * 86400 }))
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(secret),
    enc.encode(head + "." + body)
  );
  return `${head}.${body}.${b64url(sig)}`;
}

export async function verifyJWT(token, secret) {
  const parts = (token || "").split(".");
  if (parts.length !== 3) return null;
  const ok = await crypto.subtle.verify(
    "HMAC",
    await hmacKey(secret),
    unb64url(parts[2]),
    enc.encode(parts[0] + "." + parts[1])
  );
  if (!ok) return null;
  const p = JSON.parse(new TextDecoder().decode(unb64url(parts[1])));
  return p.exp > Date.now() / 1000 ? p : null;
}
