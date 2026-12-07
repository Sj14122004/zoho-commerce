import { ID_PREFIX } from "./constants.js";
import { b64url } from "./crypto.js";

export const newId = (kind) =>
  ID_PREFIX[kind] +
  "-" +
  b64url(crypto.getRandomValues(new Uint8Array(6)))
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 6)
    .toUpperCase();
export const str = (v, n) =>
  String(v ?? "")
    .trim()
    .slice(0, n);

export const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export const BUTTON_STYLE =
  "background:#0b3a5e;color:#fff;border:0;padding:12px 22px;" +
  "border-radius:6px;font-size:15px;cursor:pointer";

export function escapeHtml(s) {
  return String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );
}
