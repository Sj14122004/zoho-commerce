export const VAULT_COLUMNS = "node,molecule,form,cert,moq";
export let catalogCache = { at: 0, rows: null };
export async function vaultCatalog(env) {
  if (catalogCache.rows && Date.now() - catalogCache.at < 60000) return catalogCache.rows;
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/plants?select=${VAULT_COLUMNS}&order=node`, {
    headers: { apikey: env.SUPABASE_ANON_KEY }
  });
  if (!res.ok) throw new Error("vault unavailable");
  catalogCache = { at: Date.now(), rows: await res.json() };
  return catalogCache.rows;
}
export const nodeMoqs = async (env) =>
  Object.fromEntries((await vaultCatalog(env)).map((r) => [r.node, r.moq]));

export async function logRfq(record, env) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/log_rfq_from_api`, {
    method: "POST",
    headers: { apikey: env.SUPABASE_ANON_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      p_key: env.VAULT_RFQ_KEY,
      p_node: record.masked_node_id,
      p_buyer: record.buyer_name,
      p_email: record.email,
      p_qty: record.target_qty,
      p_company: record.company || null,
      p_message: [
        record.notes,
        record.below_moq ? "Below-MOQ exception requested." : "",
        `Ref ${record.rfq_id}`
      ]
        .filter(Boolean)
        .join(" | ")
    })
  });
  if (!res.ok) throw new Error("vault log failed");
  if (env.CREATOR_URL) {
    try {
      await fetch(env.CREATOR_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(record)
      });
    } catch {}
  }
}

const RFQ_FROM_REQUEST = {
  "Under review": "Contacted",
  Quoted: "Quoted",
  Closed: "Closed",
  Rejected: "Closed",
  Declined: "Closed"
};

export async function syncVaultRfq(o, env) {
  const status = RFQ_FROM_REQUEST[o.status];
  if ((o.kind || "rfq") !== "rfq" || !status || !env.VAULT_RFQ_KEY) return;
  try {
    await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/set_rfq_status_from_api`, {
      method: "POST",
      headers: { apikey: env.SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ p_key: env.VAULT_RFQ_KEY, p_ref: o.id, p_status: status })
    });
  } catch {}
}
