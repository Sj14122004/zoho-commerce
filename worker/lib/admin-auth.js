export const adminCache = new Map();
export async function verifyAdmin(request, env) {
  const token = (request.headers.get("Authorization") || "").replace(/^Bearer /, "");
  if (!token || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return null;
  const hit = adminCache.get(token);
  if (hit && hit.exp > Date.now()) return hit.email;
  const base = env.SUPABASE_URL.replace(/\/$/, "");
  const h = { apikey: env.SUPABASE_ANON_KEY, Authorization: "Bearer " + token };
  const [u, a] = await Promise.all([
    fetch(base + "/auth/v1/user", { headers: h }),
    fetch(base + "/rest/v1/rpc/is_admin", {
      method: "POST",
      headers: { ...h, "Content-Type": "application/json" },
      body: "{}"
    })
  ]);
  if (!u.ok || !a.ok) return null;
  const user = await u.json(),
    isAdmin = await a.json();
  if (isAdmin !== true || !user || !user.email) return null;
  adminCache.set(token, { email: user.email, exp: Date.now() + 60000 });
  if (adminCache.size > 200) adminCache.delete(adminCache.keys().next().value);
  return user.email;
}

export async function listKeys(env, prefix) {
  const names = [];
  let cursor;
  do {
    const r = await env.USERS.list({ prefix, cursor });
    r.keys.forEach((k) => names.push(k.name));
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  return names;
}

export const publicOrder = (o) => {
  const { adminNotes, ...rest } = o;
  if (rest.history) rest.history = rest.history.map(({ by, ...h }) => h);
  if (rest.thread) rest.thread = rest.thread.map(({ by, ...t }) => t);
  return rest;
};
