import { b64url, verifyJWT } from "./crypto.js";

export const ordersKey = (u) => "rfqs:" + (u.companyId || u.email);
export const loadOrders = async (u, env) => JSON.parse((await env.USERS.get(ordersKey(u))) || "[]");
export const saveOrders = (u, orders, env) =>
  env.USERS.put(ordersKey(u), JSON.stringify(orders.slice(0, 300)));
export const getUser = async (email, env) =>
  JSON.parse((await env.USERS.get("user:" + email)) || "null");
export const getCompany = async (id, env) =>
  id ? JSON.parse((await env.USERS.get("company:" + id)) || "null") : null;
export const saveCompany = (c, env) => env.USERS.put("company:" + c.id, JSON.stringify(c));
export const quoteValue = (o) => (o.quote ? Math.round(o.quote.price * o.qty * 100) / 100 : 0);
export const quoteExpired = (o) =>
  !!(o.quote && o.quote.validUntil && new Date(o.quote.validUntil + "T23:59:59Z") < new Date());

export async function ensureCompany(u, env) {
  if (u.companyId) return getCompany(u.companyId, env);
  const c = {
    id: "co_" + b64url(crypto.getRandomValues(new Uint8Array(8))),
    name: u.company || u.name + "'s company",
    owner: u.email,
    members: [u.email],
    invites: [],
    limit: 0
  };
  const old = await env.USERS.get("rfqs:" + u.email);
  u.companyId = c.id;
  u.role = "owner";
  await saveCompany(c, env);
  await env.USERS.put("user:" + u.email, JSON.stringify(u));
  if (old) await env.USERS.put(ordersKey(u), old);
  return c;
}

export async function authUser(request, env) {
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  const t = await verifyJWT(token, env.JWT_SECRET);
  if (!t) return null;
  const u = await getUser(t.email, env);
  if (!u || u.status !== "approved") return null;
  await ensureCompany(u, env);
  return u;
}
