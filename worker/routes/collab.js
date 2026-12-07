import { publicOrder } from "../lib/admin-auth.js";
import { sendMail } from "../lib/mail.js";
import { adminLink } from "../lib/notify.js";
import { loadOrders, saveOrders } from "../lib/store.js";
import { escapeHtml, str } from "../lib/util.js";
import { ARTWORK_OPEN } from "../lib/workflow.js";

export async function buyerMessage({ id, text }, me, env, request) {
  text = str(text, 1000);
  if (text.length < 2) return [{ error: "Write a message first." }, 400];
  const orders = await loadOrders(me, env),
    o = orders.find((x) => x.id === id);
  if (!o) return [{ error: "Request not found." }, 404];
  (o.thread = o.thread || []).push({
    from: "buyer",
    name: me.name,
    text,
    at: new Date().toISOString()
  });
  o.thread = o.thread.slice(-200);
  await saveOrders(me, orders, env);
  try {
    await sendMail(env, {
      to: env.ADMIN_EMAIL,
      reply_to: me.email,
      subject: `Message on ${o.id} from ${me.name}`,
      html: `<p><b>${escapeHtml(me.name)}</b> (${escapeHtml(me.email)})
          wrote on <b>${escapeHtml(o.id)}</b>:</p>
        <p style="white-space:pre-wrap">${escapeHtml(text)}</p>
        <p>Reply from the admin dashboard → Buyer Requests.</p>`
    });
  } catch {}
  return [{ message: "Message sent.", order: publicOrder(o) }, 200];
}

export async function buyerArtwork({ id, action, url, note }, me, env, request) {
  const orders = await loadOrders(me, env),
    o = orders.find((x) => x.id === id);
  if (!o || (o.kind || "rfq") !== "rfq") return [{ error: "Order not found." }, 404];
  if (!ARTWORK_OPEN.includes(o.status))
    return [
      { error: "Artwork can be shared after the quote is accepted and before QC release." },
      400
    ];
  note = str(note, 500);
  const now = new Date().toISOString(),
    list = (o.artwork = o.artwork || []);
  if (action === "submit") {
    url = str(url, 500);
    if (!/^https:\/\//.test(url))
      return [
        { error: "Paste a https:// link to the artwork file (Drive, WorkDrive, Dropbox…)." },
        400
      ];
    if (o.artworkStatus === "Proof sent")
      return [{ error: "Please approve the proof or ask for changes first." }, 400];
    list.push({
      type: "artwork",
      version: list.filter((a) => a.type === "artwork").length + 1,
      url,
      note,
      by: me.name,
      at: now
    });
    o.artworkStatus = "Artwork received";
  } else if (action === "approve" || action === "changes") {
    if (o.artworkStatus !== "Proof sent")
      return [{ error: "There is no proof waiting for your review." }, 400];
    if (action === "changes" && note.length < 3)
      return [{ error: "Describe the changes you need." }, 400];
    list.push({ type: action === "approve" ? "approval" : "changes", note, by: me.name, at: now });
    o.artworkStatus = action === "approve" ? "Approved" : "Changes requested";
  } else return [{ error: "Invalid action." }, 400];
  await saveOrders(me, orders, env);
  try {
    await sendMail(env, {
      to: env.ADMIN_EMAIL,
      reply_to: me.email,
      subject: `${o.id}: artwork – ${o.artworkStatus}`,
      html: `<p><b>${escapeHtml(me.name)}</b>: artwork for <b>${escapeHtml(o.id)}</b>
          is now <b>${escapeHtml(o.artworkStatus)}</b>.</p>
        ${url && action === "submit" ? `<p><a href="${escapeHtml(url)}">Open artwork</a></p>` : ""}
        ${note ? `<p>${escapeHtml(note)}</p>` : ""}
        <p><a href="${await adminLink(o, request, env)}">Open the order</a></p>`
    });
  } catch {}
  return [
    {
      message: {
        "Artwork received": "Artwork sent. The plant will share a print proof for your approval.",
        Approved: "Proof approved – packaging goes to print.",
        "Changes requested": "Change request sent."
      }[o.artworkStatus],
      order: publicOrder(o)
    },
    200
  ];
}
