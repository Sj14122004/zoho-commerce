import { DOCS, MARKETS } from "../lib/constants.js";
import { emailAdmin } from "../lib/notify.js";
import { authUser, ensureCompany, loadOrders, saveOrders } from "../lib/store.js";
import { checkLogin } from "./auth.js";
import { newId, str } from "../lib/util.js";
import { logRfq, nodeMoqs } from "../lib/vault.js";

export async function rfq(body, request, env) {
  const me = await authUser(request, env);
  if (!me) return [{ error: "Please log in to request a quote." }, 401];

  const buyer = str(body.buyer_name, 100);
  const items = Array.isArray(body.items)
    ? body.items.slice(0, 10)
    : [{ masked_node_id: body.masked_node_id, target_qty: body.target_qty }];
  const market = MARKETS.includes(body.market) ? body.market : "";
  const deliveryBy = /^\d{4}-\d{2}-\d{2}$/.test(body.delivery_by || "") ? body.delivery_by : "";
  const docs = (Array.isArray(body.docs) ? body.docs : []).filter((d) => DOCS.includes(d));
  const notes = str(body.notes, 500);
  if (!buyer || !items.length) return [{ error: "Invalid RFQ details." }, 400];
  const NODE_MOQ = await nodeMoqs(env);
  for (const it of items) {
    const moq = NODE_MOQ[it.masked_node_id],
      qty = Number(it.target_qty);
    if (!moq || !Number.isFinite(qty) || qty < 1) return [{ error: "Invalid RFQ details." }, 400];
    if (qty < moq && body.below_moq_ok !== true)
      return [
        {
          error:
            `${it.masked_node_id}: minimum order is ${moq.toLocaleString("en-IN")}. ` +
            "Tick “request below MOQ” to ask for an exception."
        },
        400
      ];
  }

  const origin = new URL(request.url).origin,
    now = new Date().toISOString();
  const orders = await loadOrders(me, env);
  const ids = [];
  for (const it of items) {
    const id = newId("rfq"),
      qty = Number(it.target_qty),
      belowMoq = qty < NODE_MOQ[it.masked_node_id];
    const record = {
      rfq_id: id,
      buyer_name: buyer,
      email: me.email,
      company: me.company || "",
      target_qty: qty,
      masked_node_id: it.masked_node_id,
      below_moq: belowMoq,
      market,
      delivery_by: deliveryBy,
      documents: docs.join(", "),
      notes
    };
    try {
      await logRfq(record, env);
    } catch {
      if (!ids.length) return [{ error: "Could not log the inquiry. Please try again." }, 502];
      break;
    }
    orders.unshift({
      id,
      kind: "rfq",
      node: it.masked_node_id,
      qty,
      belowMoq,
      buyer_name: buyer,
      createdBy: me.email,
      market,
      deliveryBy,
      docs,
      notes,
      status: "Submitted",
      created: now,
      history: [
        {
          status: "Submitted",
          at: now,
          note: belowMoq ? "Below-MOQ quantity requested – subject to approval / surcharge." : ""
        }
      ]
    });
    try {
      await emailAdmin(record, origin, env);
    } catch {}
    ids.push(id);
  }
  await saveOrders(me, orders, env);
  return [{ ok: true, id: ids[0], ids }, 200];
}

export async function quickRfq(body, request, env) {
  const { user: me, error } = await checkLogin(body.email, body.password, env);
  if (error) return error;
  await ensureCompany(me, env);
  const buyer = me.name,
    email = me.email;
  const node = str(body.masked_node_id, 20).toUpperCase(),
    qty = Math.floor(Number(body.target_qty));
  const moq = (await nodeMoqs(env))[node];
  if (!moq) return [{ error: "Unknown product." }, 400];
  if (!Number.isFinite(qty) || qty < 1) return [{ error: "Enter a target quantity." }, 400];
  const phone = me.phone || "";
  const record = {
    rfq_id: newId("rfq"),
    buyer_name: buyer,
    email,
    phone,
    company: me.company || "",
    target_qty: qty,
    masked_node_id: node,
    below_moq: qty < moq,
    market: "",
    delivery_by: "",
    documents: "",
    notes: [phone ? "Phone: " + phone : "", str(body.notes, 450)].filter(Boolean).join(" | ")
  };
  try {
    await logRfq(record, env);
  } catch {
    return [{ error: "Could not log the inquiry. Please try again." }, 502];
  }
  const now = new Date().toISOString(),
    belowMoq = qty < moq;
  const orders = await loadOrders(me, env);
  orders.unshift({
    id: record.rfq_id,
    kind: "rfq",
    node,
    qty,
    belowMoq,
    buyer_name: buyer,
    createdBy: email,
    market: "",
    deliveryBy: "",
    docs: [],
    notes: str(body.notes, 450),
    status: "Submitted",
    created: now,
    history: [
      {
        status: "Submitted",
        at: now,
        note: belowMoq ? "Below-MOQ quantity requested – subject to approval / surcharge." : ""
      }
    ]
  });
  await saveOrders(me, orders, env);
  try {
    await emailAdmin(record, new URL(request.url).origin, env);
  } catch {}
  return [
    {
      ok: true,
      id: record.rfq_id,
      message:
        `Thanks ${buyer}. Your request for ${node} is logged (ref ${record.rfq_id}). ` +
        `We'll reply to ${email}.`
    },
    200
  ];
}
