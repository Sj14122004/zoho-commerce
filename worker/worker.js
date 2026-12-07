import { verifyAdmin } from "./lib/admin-auth.js";
import { newCaptcha, verifyCaptcha } from "./lib/captcha.js";
import { authUser } from "./lib/store.js";
import { vaultCatalog } from "./lib/vault.js";
import { adminMessage, adminMilestone, adminProof } from "./routes/admin-collab.js";
import {
  adminBuyerDelete,
  adminBuyerStatus,
  adminBuyers,
  adminMessageDone,
  adminMessages,
  adminRequestDelete,
  adminRequestNote,
  adminRequestUpdate,
  adminRequests
} from "./routes/admin.js";
import { approvePage } from "./routes/approve.js";
import { login, register } from "./routes/auth.js";
import { chat } from "./routes/chat.js";
import { buyerArtwork, buyerMessage } from "./routes/collab.js";
import { forgotPassword, resetPassword } from "./routes/password.js";
import {
  changePassword,
  contactAdmin,
  createRequest,
  getAccount,
  getTeam,
  inviteMember,
  listOrders,
  setApprovalLimit,
  updateAccount
} from "./routes/portal.js";
import { createPO, respondQuote } from "./routes/quote.js";
import { rfqStatusPage } from "./routes/rfq-status.js";
import { quickRfq, rfq } from "./routes/rfq.js";

export default {
  async fetch(request, env) {
    const origins = String(env.ALLOWED_ORIGIN || "*")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);
    const reqOrigin = request.headers.get("Origin") || "";
    const cors = {
      "Access-Control-Allow-Origin": origins.includes("*")
        ? "*"
        : origins.includes(reqOrigin)
          ? reqOrigin
          : origins[0],
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      Vary: "Origin"
    };
    const json = (obj, status = 200) =>
      new Response(JSON.stringify(obj), {
        status,
        headers: { ...cors, "Content-Type": "application/json" }
      });

    if (request.method === "OPTIONS") return new Response(null, { headers: cors });

    const path = new URL(request.url).pathname;
    if (path === "/approve") return approvePage(request, env);
    if (path === "/rfq-status") return rfqStatusPage(request, env);
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }

    if (path === "/chat") {
      try {
        const [o, st] = await chat(body, request, env);
        return json(o, st);
      } catch {
        return json({ error: "Assistant unavailable." }, 502);
      }
    }

    if (path === "/captcha") return json(await newCaptcha(env));
    if (path === "/catalog") {
      try {
        return json({ catalog: await vaultCatalog(env) });
      } catch {
        return json({ error: "Catalog unavailable." }, 502);
      }
    }

    const ADMIN = {
      "/admin/buyers": adminBuyers,
      "/admin/buyers/status": adminBuyerStatus,
      "/admin/buyers/delete": adminBuyerDelete,
      "/admin/requests": adminRequests,
      "/admin/requests/update": adminRequestUpdate,
      "/admin/requests/note": adminRequestNote,
      "/admin/requests/delete": adminRequestDelete,
      "/admin/messages": adminMessages,
      "/admin/messages/done": adminMessageDone,
      "/admin/requests/message": adminMessage,
      "/admin/requests/proof": adminProof,
      "/admin/requests/milestone": adminMilestone
    };
    if (ADMIN[path]) {
      try {
        const admin = await verifyAdmin(request, env);
        if (!admin) return json({ error: "Admin login required." }, 401);
        return json(...(await ADMIN[path](body, admin, env, request)));
      } catch {
        return json({ error: "Server error" }, 500);
      }
    }

    const PORTAL = {
      "/orders": listOrders,
      "/account": getAccount,
      "/account/update": updateAccount,
      "/account/password": changePassword,
      "/contact": contactAdmin,
      "/rfq/respond": respondQuote,
      "/rfq/po": createPO,
      "/request": createRequest,
      "/request/message": buyerMessage,
      "/rfq/artwork": buyerArtwork,
      "/team": getTeam,
      "/team/invite": inviteMember,
      "/team/limit": setApprovalLimit
    };
    if (PORTAL[path]) {
      try {
        const me = await authUser(request, env);
        if (!me) return json({ error: "Please log in again." }, 401);
        return json(...(await PORTAL[path](body, me, env, request)));
      } catch {
        return json({ error: "Server error" }, 500);
      }
    }

    if (!(await verifyCaptcha(body.captcha_token, body.captcha_answer, env))) {
      return json({ error: "Incorrect or expired code. Please type the new code." }, 403);
    }

    try {
      if (path === "/register") return json(...(await register(body, request, env)));
      if (path === "/login") return json(...(await login(body, env)));
      if (path === "/rfq") return json(...(await rfq(body, request, env)));
      if (path === "/rfq/quick") return json(...(await quickRfq(body, request, env)));
      if (path === "/forgot") return json(...(await forgotPassword(body, env)));
      if (path === "/reset") return json(...(await resetPassword(body, env)));
    } catch (e) {
      return json({ error: "Server error" }, 500);
    }
    return json({ error: "Not found" }, 404);
  }
};
