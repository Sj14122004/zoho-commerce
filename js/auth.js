/* Auth + API client. With CONFIG.API_BASE empty it runs in local demo mode (localStorage only). */
const SESSION_KEY = "jollyrx_session";
const DEMO = !CONFIG.API_BASE;

const Auth = {
  session() { try { return JSON.parse(localStorage.getItem(SESSION_KEY)); } catch { return null; } },
  logout() { localStorage.removeItem(SESSION_KEY); },

  async register(name, email, password, captcha, company, phone) {
    if (DEMO) {
      Auth._demoUser(email, { name: name.trim(), company: (company || "").trim(), createdAt: new Date().toISOString() });
      return Auth._demoLogin({ name: name.trim(), email });
    }
    const res = await Auth._post("/register", { name, email, password, company, phone, ...captcha });
    return res.pending ? res : Auth._save(res);   // pending accounts get no session
  },
  async login(email, password, captcha) {
    if (DEMO) {
      return Auth._demoLogin({ name: Auth._demoUser(email).name || Auth.nameFromEmail(email), email });
    }
    return Auth._save(await Auth._post("/login", { email, password, ...captcha }));
  },
  /* ----- RFQs & requests -----
     payload: { buyer_name, items:[{masked_node_id,target_qty}], market, delivery_by, docs[], notes, below_moq_ok } */
  async submitRFQ(payload, captcha) {
    if (DEMO) {
      const now = new Date().toISOString(), ids = [], log = Auth._log();
      for (const it of payload.items) {
        const f = findNode(it.masked_node_id), below = f && it.target_qty < f.moqQty;
        if (below && !payload.below_moq_ok) throw new Error(`${f.node}: minimum order is ${f.moqQty.toLocaleString()}. Tick “request below MOQ” to ask for an exception.`);
        const id = Auth._id("RFQ");
        log.unshift({ id, kind: "rfq", node: it.masked_node_id, qty: it.target_qty, belowMoq: !!below, buyer_name: payload.buyer_name,
                      market: payload.market, deliveryBy: payload.delivery_by, docs: payload.docs, notes: payload.notes,
                      email: Auth.session().user.email, createdBy: Auth.session().user.email, status: "Submitted", created: now,
                      history: [{ status: "Submitted", at: now, note: below ? "Below-MOQ quantity requested – subject to approval / surcharge." : "" }] });
        ids.push(id);
      }
      Auth._log(log);
      return { ok: true, id: ids[0], ids };
    }
    return Auth._post("/rfq", { ...payload, ...captcha }, Auth.session().token);
  },
  // kind: sample | audit | sourcing
  async createRequest(kind, node, details) {
    if (DEMO) {
      const now = new Date().toISOString(), log = Auth._log();
      if (kind === "sample" && !(details.qty >= 1 && details.qty <= 1000)) throw new Error("Sample quantity must be between 1 and 1,000 units.");
      if (kind === "sourcing" && String(details.molecule || "").trim().length < 2) throw new Error("Enter the molecule you need.");
      if (kind === "complaint" && String(details.description || "").trim().length < 10) throw new Error("Describe the problem (at least 10 characters).");
      if (kind === "forecast" && !(details.months || []).some(m => m.qty > 0)) throw new Error("Enter the quantity you expect for at least one month.");
      const id = Auth._id({ sample: "SMP", audit: "AUD", sourcing: "SRC", complaint: "CMP", forecast: "FCT" }[kind]);
      const qty = kind === "sample" ? Number(details.qty) : kind === "forecast" ? details.months.reduce((a, m) => a + m.qty, 0) : 0;
      if (kind === "sample") delete details.qty;
      log.unshift({ id, kind, node: node || "", qty, buyer_name: Auth.displayName(),
                    email: Auth.session().user.email, createdBy: Auth.session().user.email, status: "Submitted", created: now,
                    history: [{ status: "Submitted", at: now, note: "" }], details });
      Auth._log(log);
      return { ok: true, id };
    }
    return Auth._authed("/request", { kind, node, details });
  },
  /* decision: accept | decline | counter | approve | reject-approval; extra: { nda, reason, target_price, lead_time, message } */
  async respondQuote(id, decision, extra = {}) {
    if (DEMO) {
      const log = Auth._log(), o = log.find(x => x.id === id), now = new Date().toISOString();
      if (!o) throw new Error("RFQ not found.");
      const push = (st, note) => { o.status = st; o.history.push({ status: st, at: now, note }); };
      const role = Auth.demoRole(), limit = Auth._team().limit || 0, me = Auth.displayName();
      if (decision === "counter") {
        if (o.status !== "Quoted") throw new Error("You can only negotiate a quote that is open.");
        if (!(Number(extra.target_price) > 0)) throw new Error("Enter your target unit price.");
        (o.counters = o.counters || []).push({ price: Number(extra.target_price), leadTime: extra.lead_time || "", message: extra.message || "", at: now, by: me });
        push("Negotiating", `Counter-offer: ${o.quote.currency} ${extra.target_price}/unit${extra.lead_time ? ", " + extra.lead_time : ""}`);
      } else if (decision === "accept") {
        if (o.status !== "Quoted") throw new Error("Only an open quote can be accepted.");
        if (Auth.quoteExpired(o)) throw new Error("This quote has expired. Ask for a revised quote.");
        if (!extra.nda) throw new Error("Please accept the NDA to continue.");
        o.ndaAcceptedAt = now;
        const value = Math.round(o.quote.price * o.qty * 100) / 100;
        if (role === "buyer" && limit > 0 && value > limit) {
          o.approval = { requestedBy: me, value, at: now };
          push("Awaiting approval", `Value ${o.quote.currency} ${value.toLocaleString("en-US")} is above your company's limit – sent for approval.`);
        } else { o.acceptedBy = me; push("Accepted", "Quote accepted by " + me + ". NDA accepted."); }
      } else if (decision === "approve" || decision === "reject-approval") {
        if (o.status !== "Awaiting approval") throw new Error("Nothing to approve.");
        if (role === "buyer") throw new Error("Only an approver or the account owner can do this.");
        if (decision === "approve") { o.acceptedBy = o.approval.requestedBy; push("Accepted", "Approved by " + me + ". NDA accepted."); }
        else push("Quoted", "Approval rejected by " + me + (extra.reason ? ": " + extra.reason : ""));
      } else if (decision === "decline") {
        if (!["Quoted", "Negotiating"].includes(o.status)) throw new Error("Only an open quote can be declined.");
        push("Declined", extra.reason || "");
      }
      Auth._log(log);
      return { message: { Negotiating: "Counter-offer sent. You'll be emailed when the revised quote arrives.",
                          "Awaiting approval": "Sent to your company's approver – the quote is above your approval limit.",
                          Accepted: "Quote accepted. Next step: create a purchase order.", Declined: "Quote declined.",
                          Quoted: "Approval rejected – the quote is open again." }[o.status], order: o };
    }
    return Auth._authed("/rfq/respond", { id, decision, ...extra });
  },
  async createPO(id, po) {
    if (DEMO) {
      const log = Auth._log(), o = log.find(x => x.id === id), now = new Date().toISOString();
      if (!o || o.status !== "Accepted") throw new Error("A purchase order can only be raised on an accepted quote.");
      if (!po.number) throw new Error("Enter your PO number.");
      if (!po.terms) throw new Error("Choose payment terms.");
      if ((po.address || "").length < 10) throw new Error("Enter the full delivery address.");
      const value = Math.round(o.quote.price * o.qty * 100) / 100;
      o.po = { ...po, at: now, by: Auth.displayName(), value, currency: o.quote.currency, milestones: Auth._milestones(po.plan, po.terms, value) };
      o.status = "PO issued"; o.history.push({ status: "PO issued", at: now, note: `PO ${po.number} · ${po.terms}` });
      Auth._log(log);
      return { message: `PO ${po.number} sent. Production updates will appear here.`, order: o };
    }
    return Auth._authed("/rfq/po", { id, ...po });
  },
  quoteExpired: o => !!(o.quote && o.quote.validUntil && new Date(o.quote.validUntil + "T23:59:59") < new Date()),

  /* ----- Message thread on any request ----- */
  async sendMessage(id, text) {
    text = String(text || "").trim();
    if (DEMO) {
      if (text.length < 2) throw new Error("Write a message first.");
      const log = Auth._log(), o = log.find(x => x.id === id);
      if (!o) throw new Error("Request not found.");
      (o.thread = o.thread || []).push({ from: "buyer", name: Auth.displayName(), text, at: new Date().toISOString() });
      Auth._log(log);
      return { message: "Message sent.", order: o };
    }
    return Auth._authed("/request/message", { id, text });
  },
  /* ----- Packaging artwork: action = submit | approve | changes ----- */
  async artwork(id, action, url, note) {
    if (DEMO) {
      const log = Auth._log(), o = log.find(x => x.id === id), now = new Date().toISOString();
      if (!o) throw new Error("Order not found.");
      if (!Auth.ARTWORK_OPEN.includes(o.status)) throw new Error("Artwork can be shared after the quote is accepted and before QC release.");
      const list = (o.artwork = o.artwork || []);
      if (action === "submit") {
        if (!/^https:\/\//.test(url || "")) throw new Error("Paste a https:// link to the artwork file (Drive, WorkDrive, Dropbox…).");
        list.push({ type: "artwork", version: list.filter(a => a.type === "artwork").length + 1, url, note, by: Auth.displayName(), at: now });
        o.artworkStatus = "Artwork received";
      } else {
        if (o.artworkStatus !== "Proof sent") throw new Error("There is no proof waiting for your review.");
        if (action === "changes" && String(note || "").trim().length < 3) throw new Error("Describe the changes you need.");
        list.push({ type: action === "approve" ? "approval" : "changes", note, by: Auth.displayName(), at: now });
        o.artworkStatus = action === "approve" ? "Approved" : "Changes requested";
      }
      Auth._log(log);
      return { message: { "Artwork received": "Artwork sent. The plant will share a print proof for your approval.",
                          Approved: "Proof approved – packaging goes to print.", "Changes requested": "Change request sent." }[o.artworkStatus], order: o };
    }
    return Auth._authed("/rfq/artwork", { id, action, url, note });
  },
  ARTWORK_OPEN: ["Accepted", "PO issued", "Tech transfer", "Exhibit batch", "Commercial batch"],
  ORDER_STAGES: ["PO issued", "Tech transfer", "Exhibit batch", "Commercial batch", "QC release", "Dispatched", "Delivered"],
  milestoneDue: (o, m) => Auth.ORDER_STAGES.indexOf(o.status) >= Auth.ORDER_STAGES.indexOf(m.trigger),
  _milestones(plan, terms, value) {
    const rows = plan === "30-40-30"
      ? [["Advance", 30, "PO issued"], ["After QC release", 40, "QC release"], ["On delivery", 30, "Delivered"]]
      : terms === "Advance payment" ? [["Advance", 100, "PO issued"]]
      : terms === "LC at sight" ? [["LC at sight (on dispatch)", 100, "Dispatched"]]
      : [[terms + " after delivery", 100, "Delivered"]];
    return rows.map(([label, pct, trigger]) => ({ label, pct, trigger, amount: Math.round(value * pct) / 100, status: "pending" }));
  },

  /* ----- Company team ----- */
  async team() {
    if (DEMO) {
      const t = Auth._team(), s = Auth.session();
      return { company: { name: Auth._demoUser(s.user.email).company || Auth.displayName() + "'s company", limit: t.limit || 0 },
               members: [{ name: Auth.displayName(), email: s.user.email, role: Auth.demoRole() }, ...(t.members || [])],
               invites: t.invites || [], me: { role: Auth.demoRole() } };
    }
    return Auth._authed("/team", {});
  },
  async invite(email, role) {
    if (DEMO) {
      if (Auth.demoRole() !== "owner") throw new Error("Only the account owner can invite colleagues.");
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("Enter a valid email.");
      const t = Auth._team();
      t.invites = (t.invites || []).filter(i => i.email !== email).concat({ email, role, at: new Date().toISOString() });
      Auth._team(t);
      return { message: `Demo mode: invitation recorded for ${email} (no email server).` };
    }
    return Auth._authed("/team/invite", { email, role });
  },
  async setLimit(limit) {
    if (DEMO) {
      if (Auth.demoRole() !== "owner") throw new Error("Only the account owner can change the approval limit.");
      const t = Auth._team(); t.limit = Math.max(0, Math.round(Number(limit) || 0)); Auth._team(t);
      return { message: t.limit ? `Quotes above ${t.limit.toLocaleString("en-US")} now need approval.` : "Approval limit removed." };
    }
    return Auth._authed("/team/limit", { limit });
  },
  // Demo only: which role you are playing (owner / approver / buyer), to show the approval workflow
  demoRole(set) {
    if (set) localStorage.setItem("demo_role", set);
    return DEMO ? localStorage.getItem("demo_role") || "owner" : (Auth.session() && Auth.session().user.role) || "owner";
  },

  /* Demo only: plays the admin's part so every flow can be shown without the server */
  demoAdvance(id) {
    const log = Auth._log(), o = log.find(x => x.id === id);
    if (!o) return;
    const f = findNode(o.node), now = Date.now(), at = (m = 0) => new Date(now + m).toISOString();
    const step = (st, note, m) => { o.status = st; o.history.push({ status: st, at: at(m), note }); };
    const kind = o.kind || "rfq";
    const last = (o.thread || []).slice(-1)[0];
    if (last && last.from === "buyer") {
      o.thread.push({ from: "admin", name: "JollyRx team", text: "Thanks – we've checked with the plant and will confirm by email today.", at: at() });
      Auth._log(log); return;
    }
    if (["Artwork received", "Changes requested"].includes(o.artworkStatus)) {
      o.artwork.push({ type: "proof", version: o.artwork.filter(a => a.type === "proof").length + 1, url: "demo", note: "Print proof on 10x10 blister foil.", by: "JollyRx team", at: at() });
      o.artworkStatus = "Proof sent"; Auth._log(log); return;
    }
    const due = o.po && (o.po.milestones || []).find(m => m.status !== "paid" && Auth.milestoneDue(o, m));
    if (due) {
      if (due.status === "pending") { due.status = "invoiced"; due.invoiceUrl = "demo"; due.invoicedAt = at(); }
      else { due.status = "paid"; due.paidAt = at(); }
      Auth._log(log); return;
    }
    if (kind === "rfq") {
      const basePrice = f && f.form === "Injectables" ? 0.42 : 0.021;
      const quote = (price, v) => ({ version: v, price, currency: "USD", leadTime: f ? f.leadTime : "6 weeks",
        validUntil: new Date(now + 30 * 864e5).toISOString().slice(0, 10), incoterm: "FOB", at: at() });
      if (o.status === "Submitted" || o.status === "Under review") {
        if (o.status === "Submitted") step("Under review", "Checking capacity with the plant.", -60000);
        o.quote = quote(basePrice, 1); step("Quoted", "Price includes primary packaging.");
      } else if (o.status === "Negotiating") {
        const ask = o.counters.at(-1).price, revised = +((o.quote.price + ask) / 2).toFixed(4);
        (o.quotes = o.quotes || []).push(o.quote); o.quote = quote(revised, o.quote.version + 1);
        step("Quoted", `Revised offer – we met you halfway at ${revised}.`);
      } else if (o.status === "Accepted") {
        o.vault = [{ name: "GMP certificate", url: "demo", expiry: f && f.quality ? f.quality.gmpExpiry : "" },
                   { name: "Certificate of Analysis (COA)", url: "demo", expiry: "" },
                   { name: "Plant identity & NDA counter-signed", url: "demo", expiry: "" }];
        o.history.push({ status: "Accepted", at: at(), note: "Documents released to your vault." });
      } else {
        const PROD = ["PO issued", "Tech transfer", "Exhibit batch", "Commercial batch", "QC release", "Dispatched", "Delivered"];
        const i = PROD.indexOf(o.status);
        if (i < 0 || i === PROD.length - 1) return;
        const next = PROD[i + 1];
        if (["Exhibit batch", "Commercial batch"].includes(next)) {
          (o.batches = o.batches || []).push({ no: (next === "Exhibit batch" ? "EXB-" : "CMB-") + Math.floor(1000 + Math.random() * 9000),
            qty: next === "Exhibit batch" ? Math.round(o.qty * 0.1) : o.qty, stage: next, coa: "demo", at: at() });
        }
        step(next, { "Tech transfer": "Process and methods transferred.", "Exhibit batch": "Exhibit batch manufactured – CoA attached.",
                     "Commercial batch": "Commercial batch manufactured – CoA attached.", "QC release": "QC released the batch.",
                     Dispatched: "Shipped – AWB shared by email.", Delivered: "Delivered to your warehouse." }[next]);
      }
    } else {
      const FLOW = { sample: ["Submitted", "Approved", "Dispatched", "Delivered"], audit: ["Submitted", "Scheduled", "Completed"],
                     sourcing: ["Submitted", "Searching", "Match found"],
                     complaint: ["Submitted", "Investigating", "CAPA in progress", "Closed"], forecast: ["Submitted", "Confirmed"] }[kind];
      const i = FLOW.indexOf(o.status);
      if (i < 0 || i === FLOW.length - 1) return;
      step(FLOW[i + 1], { Approved: "Sample approved.", Dispatched: "Courier booked.", Delivered: "Sample delivered.",
        Scheduled: "Audit scheduled – agenda emailed.", Completed: "Audit completed – report in your inbox.",
        Searching: "Checking our partner plants.", "Match found": "A partner plant can make this – we'll send a quote.",
        Investigating: "QA is reviewing the retained samples and batch record.",
        "CAPA in progress": "Root cause: foil sealing temperature drift. CAPA: sealing parameters re-validated.",
        Closed: "CAPA verified effective. Replacement stock credited.", Confirmed: "Capacity reserved for the quantities you shared." }[FLOW[i + 1]] || "");
    }
    Auth._log(log);
  },

  // demo storage helpers
  _log(set) {
    if (set) { localStorage.setItem("rfq_log", JSON.stringify(set)); return set; }
    return JSON.parse(localStorage.getItem("rfq_log") || "[]");
  },
  _team(set) {
    const k = "demo_team:" + (Auth.session() ? Auth.session().user.email : "");
    if (set) { localStorage.setItem(k, JSON.stringify(set)); return set; }
    return JSON.parse(localStorage.getItem(k) || "{}");
  },
  _id: p => p + "-" + Math.random().toString(36).slice(2, 8).toUpperCase(),


  // Forgot password: step 1 emails a 6-digit code, step 2 sets the new password
  async forgot(email, captcha) {
    if (DEMO) {
      const code = String(Math.floor(Math.random() * 1000000)).padStart(6, "0");
      sessionStorage.setItem("demo_otp", email.toLowerCase() + ":" + code);
      return { ok: true, message: "Demo mode (no email server): your code is " + code };
    }
    return Auth._post("/forgot", { email, ...captcha });
  },
  async resetPassword(email, otp, password, captcha) {
    if (DEMO) {
      if (sessionStorage.getItem("demo_otp") !== email.toLowerCase() + ":" + otp.trim()) throw new Error("Invalid or expired code. Request a new one.");
      sessionStorage.removeItem("demo_otp");
      return { ok: true, message: "Password updated. You can log in now." };
    }
    return Auth._post("/reset", { email, otp, password, ...captcha });
  },

  /* ----- Buyer portal (logged in) ----- */
  async orders() {
    if (DEMO) {
      const me = Auth.session().user.email.toLowerCase();
      return (JSON.parse(localStorage.getItem("rfq_log") || "[]"))
        .filter(o => (o.email || "").toLowerCase() === me && o.id).map(o => ({ kind: "rfq", ...o }));
    }
    return (await Auth._authed("/orders", {})).orders || [];
  },
  async account() {
    if (DEMO) {
      const s = Auth.session(), u = Auth._demoUser(s.user.email);
      return { name: Auth.displayName(s), email: s.user.email, company: u.company || "", status: "approved", createdAt: u.createdAt || null,
               role: Auth.demoRole(), approvalLimit: Auth._team().limit || 0 };
    }
    return (await Auth._authed("/account", {})).account;
  },
  async updateAccount(name, company) {
    if (DEMO) {
      Auth._demoUser(Auth.session().user.email, { name, company });
      const s = Auth.session(); s.user.name = name; Auth._save(s);
      return { message: "Profile saved." };
    }
    const res = await Auth._authed("/account/update", { name, company });
    Auth._save({ token: res.token, user: res.user });   // keep the new name in the session
    return res;
  },
  async changePassword(current, password) {
    if (DEMO) return { message: "Demo mode: passwords are not stored, so nothing was changed." };
    return Auth._authed("/account/password", { current, password });
  },
  async contactAdmin(subject, message, rfq_id) {
    if (DEMO) {
      const log = JSON.parse(localStorage.getItem("contact_log") || "[]");
      log.unshift({ subject, message, rfq_id, email: Auth.session().user.email, at: new Date().toISOString() });
      localStorage.setItem("contact_log", JSON.stringify(log));
      return { message: "Demo mode: message saved locally (no email server)." };
    }
    return Auth._authed("/contact", { subject, message, rfq_id });
  },

  async chat(message, history, context) {
    return Auth._post("/chat", { message, history, context });
  },

  // Fallback only: "rahul.sharma92@gmail.com" -> "Rahul Sharma"
  nameFromEmail(email) {
    return String(email).split("@")[0].replace(/[\d_]+/g, " ").split(/[.\-\s]+/).filter(Boolean)
      .map(w => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(" ") || "Buyer";
  },
  displayName(s = Auth.session()) {
    return s ? (s.user.name && !s.user.name.includes("@") ? s.user.name : Auth.nameFromEmail(s.user.email)) : "";
  },

  // demo-only profile store: email -> { name, company, createdAt }
  _demoUser(email, patch) {
    const all = JSON.parse(localStorage.getItem("demo_users") || "{}"), k = String(email).trim().toLowerCase();
    let u = all[k]; if (typeof u === "string") u = { name: u };          // older format
    u = { ...(u || {}), ...(patch || {}) };
    if (patch) { all[k] = u; localStorage.setItem("demo_users", JSON.stringify(all)); }
    return u;
  },
  _authed(path, body) {
    const s = Auth.session();
    if (!s) return Promise.reject(new Error("Please log in again."));
    return Auth._post(path, body, s.token);
  },

  _demoLogin(user) { return Auth._save({ token: "demo", user }); },
  _save(res) { localStorage.setItem(SESSION_KEY, JSON.stringify(res)); return res; },
  async _post(path, body, token) {
    const r = await fetch(CONFIG.API_BASE + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: JSON.stringify(body)
    });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && token) Auth.logout();
    if (!r.ok) throw new Error(data.error || "Request failed (" + r.status + ")");
    return data;
  }
};

/* Text CAPTCHA widget.
   mountCaptcha(el, { lazy }) -> { payload(), reset() }
   payload() returns { captcha_token, captcha_answer } or throws a readable Error.
   With a Worker the code is drawn and checked on the server; in demo mode it is local only. */
function mountCaptcha(el, opts = {}) {
  el.classList.add("captcha");
  el.innerHTML = `<div class="captcha-row"><img alt="Security code"><button type="button" class="captcha-new" title="Show a new code" aria-label="Show a new code">↻</button></div>
    <input class="captcha-input" placeholder="Type the code shown above" maxlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false">`;
  const img = el.querySelector("img"), input = el.querySelector("input");
  let token = "", demoCode = "";

  async function reset() {
    input.value = "";
    token = ""; img.removeAttribute("src");
    try {
      let svg;
      if (DEMO) {
        const c = "ABCDEFGHJKMNPQRSTUVWXYZ23456789", r = crypto.getRandomValues(new Uint8Array(5));
        demoCode = Array.from(r, b => c[b % c.length]).join("");
        svg = demoCaptchaSvg(demoCode);
      } else {
        const res = await Auth._post("/captcha", {});
        token = res.token; svg = res.svg;
      }
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    } catch { img.alt = "Could not load the code – press ↻"; }
  }
  el.querySelector(".captcha-new").onclick = reset;
  if (!opts.lazy) reset();

  return {
    reset,
    payload() {
      const answer = input.value.trim().toUpperCase();
      if (!answer) throw new Error("Please type the security code.");
      if (DEMO) {
        if (answer !== demoCode) throw new Error("Incorrect code. Please type the new code.");
        return {};
      }
      return { captcha_token: token, captcha_answer: answer };
    }
  };
}

function demoCaptchaSvg(code) {
  const r = (a, b) => a + Math.random() * (b - a);
  let s = '<svg xmlns="http://www.w3.org/2000/svg" width="170" height="54" viewBox="0 0 170 54"><rect width="170" height="54" fill="#eef3f6"/>';
  for (let i = 0; i < 6; i++) s += `<line x1="${r(0, 170)}" y1="${r(0, 54)}" x2="${r(0, 170)}" y2="${r(0, 54)}" stroke="#8fb0c2" stroke-width="${r(1, 2)}"/>`;
  [...code].forEach((c, i) => {
    const x = 18 + i * 29 + r(-3, 3), y = 37 + r(-5, 5);
    s += `<text x="${x}" y="${y}" font-family="Georgia,serif" font-size="${r(26, 32)}" font-weight="700" fill="#0b3a5e" transform="rotate(${r(-22, 22)} ${x} ${y})">${c}</text>`;
  });
  for (let i = 0; i < 25; i++) s += `<circle cx="${r(0, 170)}" cy="${r(0, 54)}" r="1.2" fill="#5d8aa3"/>`;
  return s + "</svg>";
}
