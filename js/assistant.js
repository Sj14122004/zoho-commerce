/* JollyRx assistant: guided buyer registration (sent to admin for approval) + Q&A.
   Passwords are typed into a masked field and sent only to the registration endpoint, never to the AI. */
(function () {
  const history = [];                // Q&A turns only
  let reg = null;                    // active registration: { step, data }
  const STEPS = [
    { key: "name",     ask: "What is your full name?" },
    { key: "email",    ask: "What is your work email? (the admin will use it to contact you)" },
    { key: "company",  ask: "Which company do you represent?" },
    { key: "password", ask: "Choose a password (min 8 characters). It is sent securely to the server and never shared with the AI." }
  ];

  /* ----- Application knowledge (used for built-in answers AND as reference data for the AI) ----- */
  const nodes = (typeof FORMULATIONS !== "undefined" ? FORMULATIONS : []);
  const nodeLine = f => `${f.node}: ${f.molecule}, ${f.form}, ${f.cert}, MOQ ${f.moq}`;
  const KNOWLEDGE = [
    { keys: ["jollyrx", "about", "platform", "do you do", "who are"],
      text: "JollyRx is a B2B pharmaceutical contract-manufacturing platform. It connects buyers with certified plants while keeping each plant's identity confidential, using masked Node IDs." },
    { keys: ["formulation", "product", "available", "list", "catalog", "molecule", "medicine", "drug", "nodes"],
      text: "Available formulations:\n" + nodes.map(nodeLine).join("\n") },
    { keys: ["regist", "sign up", "signup", "account", "join", "approval", "approve"],
      text: "Registration: press “Register as buyer”, give your name, work email, company and a password. Your details go to the JollyRx admin for approval. After approval you get an email and can log in." },
    { keys: ["login", "log in", "sign in"],
      text: "You can log in only after the admin has approved your registration. Use the Log in button on the formulations page." },
    { keys: ["forgot", "reset", "password", "otp", "lost", "can't log", "cannot log"],
      text: "Forgot your password? On the login page press “Forgot password?”, enter your email, and we'll email you a 6-digit code. Enter the code and your new password. Direct link: login.html#forgot" },
    { keys: ["rfq", "quote", "quotation", "order", "buy", "purchase", "price", "pricing", "cost", "cart"],
      text: "There is no retail pricing or cart. Log in, choose a formulation, press “Request Quote (RFQ)”, and enter your name and target quantity. The inquiry is logged against the Node ID and the admin is emailed." },
    { keys: ["moq", "minimum", "quantity"],
      text: "Minimum order quantities:\n" + nodes.map(f => `${f.node}: ${f.moq}`).join("\n") +
            "\nThe RFQ form starts at the MOQ but you can type any quantity. To go below it, tick “Request below MOQ” – the admin checks with the plant (a surcharge may apply). For a few hundred units, request a sample instead." },
    { keys: ["sample", "trial", "test batch", "small quantity"],
      text: "Open a product's details and press “Request sample” – up to 1,000 units for analytical testing, stability, bioequivalence or a regulatory filing. Track it under Orders (ID starts with SMP-)." },
    { keys: ["audit", "inspect", "visit", "quality profile", "warning letter", "recall", "inspection"],
      text: "Each product's details show a quality profile: inspections, warning letters, recalls, import alerts, customer audits and GMP expiry. You can also press “Request audit” (on-site, remote or questionnaire) – ID starts with AUD-." },
    { keys: ["can't find", "cannot find", "not listed", "sourcing", "other molecule", "new molecule", "source"],
      text: "Can't find your molecule? Use “Post a sourcing request” under the products. Give the molecule, strength, form, volume and market – the team checks partner plants and replies (ID starts with SRC-)." },
    { keys: ["negotiat", "counter", "lower price", "discount", "revised"],
      text: "On an open quote press “Negotiate” and enter your target unit price and lead time. The admin sends a revised quote (v2, v3…); earlier versions stay visible. Quotes expire on their “valid until” date." },
    { keys: ["purchase order", "po ", "payment terms", "invoice"],
      text: "After you accept a quote, the Track page shows a “Create purchase order” form: your PO number, payment terms (Advance, LC at sight, Net 30, Net 60) and delivery address." },
    { keys: ["production", "batch", "tech transfer", "exhibit", "dispatch", "shipment", "tracking"],
      text: "After the PO, Track shows production: tech transfer → exhibit batch → commercial batch → QC release → dispatched → delivered, with batch numbers and a CoA for each batch." },
    { keys: ["team", "colleague", "invite", "approver", "approval limit", "role"],
      text: "Under My account → Company team the owner can invite colleagues as buyer or approver and set an approval limit. A buyer accepting a quote above the limit sends it to an approver first." },
    { keys: ["eligib", "country", "register in", "export to", "kenya", "nigeria", "peru", "uae"],
      text: "Pick a target country above the product list to see which nodes meet its rules (e.g. WHO-GMP or EU-GMP needs); tick “Only eligible nodes” to filter. It's guidance – always confirm with the regulator." },
    { keys: ["csv", "upload", "spreadsheet", "excel"],
      text: "Press “Upload RFQ list (CSV)” and choose a file with one product per line: node,quantity (for example NODE-BD-01,500000). You can keep several named RFQ lists in the bottom bar." },
    { keys: ["vault", "my documents", "download"],
      text: "Once you accept a quote with the NDA, plant documents (GMP certificate, CoA, licences) are released to the Document vault on the Track page, with expiry dates." },
    { keys: ["message", "chat with", "ask the team", "talk to", "thread"],
      text: "Every request has its own message thread: open it under Track and use “Messages with JollyRx”. The team replies there and by email." },
    { keys: ["milestone", "payment", "pay ", "invoice", "advance", "installment", "instalment"],
      text: "When you create a PO you can pay as per the terms or in milestones: 30% advance, 40% after QC release, 30% on delivery. The Track page shows each milestone as upcoming, due, invoiced or paid, with the invoice link." },
    { keys: ["artwork", "label", "carton", "packaging design", "proof", "leaflet"],
      text: "After you accept a quote, share your packaging artwork link on the Track page. The plant sends a print proof; you approve it or request changes before anything is printed." },
    { keys: ["complaint", "defect", "problem with", "damaged", "deviation", "capa", "quality issue"],
      text: "If a delivery has a problem, open the order under Track and press “Report a quality issue” (batch, severity, description). QA investigates with the plant and posts the root cause and CAPA – ID starts with CMP-." },
    { keys: ["forecast", "reserve capacity", "plan ahead", "next months", "future demand"],
      text: "Open a product's details and press “Share forecast” to give your expected quantities for the next 6 months. The plant confirms the capacity it can reserve – no commitment until you send an RFQ (ID starts with FCT-)." },
    { keys: ["dashboard", "chart", "statistics", "summary"],
      text: "My account has a dashboard: total, open and waiting requests, purchase orders, a requests-by-status chart and requests per month." },
    { keys: ["cert", "gmp", "schedule m", "quality", "compliance"],
      text: "Certifications:\n" + nodes.map(f => `${f.node}: ${f.cert}`).join("\n") },
    { keys: ["plant", "factory", "address", "licen", "real name", "confidential", "mask", "identity", "who makes"],
      text: "Plant names, addresses and licence numbers are confidential and are never shown on the website or by this assistant. The admin team shares them only after an RFQ is qualified." },
    { keys: ["compare", "comparison", "difference", "versus", "vs"],
      text: "Tick “Compare” on 2–3 product cards, then press Compare in the bar at the bottom to see molecule, certification, MOQ, pharmacopeia, dossier, lead time, capacity and audit date side by side." },
    { keys: ["rfq list", "multiple", "bulk", "several", "many products", "cart"],
      text: "Use “+ Add to RFQ list” on any product, then press “Request quotes” in the bottom bar to send one request for all of them. Each product gets its own RFQ ID." },
    { keys: ["document", "coa", "dossier", "ctd", "stability", "specification", "certificate"],
      text: "In the RFQ form you can request documents: COA, GMP certificate, CTD dossier, stability data and product specification. Dossier status per node: " + nodes.map(f => `${f.node} – ${f.dossier}`).join("; ") + "." },
    { keys: ["accept", "decline", "nda", "quote received", "landed", "freight", "duty"],
      text: "When the admin sends a quote, open it under Track. You'll see unit price, lead time and validity, a landed-cost calculator (freight, insurance, duty), and Accept (with NDA) or Decline buttons." },
    { keys: ["lead time", "delivery", "capacity", "how fast", "how long"],
      text: "Lead times and capacity:\n" + nodes.map(f => `${f.node}: ${f.leadTime}, ${f.capacity}`).join("\n") },
    { keys: ["contact", "email", "phone", "support", "admin"],
      text: "After you register or send an RFQ, the JollyRx admin team contacts you by email." }
  ];
  const FALLBACK = "I can help with: what JollyRx is, formulations, MOQ, samples, audits, sourcing, quotes and POs, payments, artwork, complaints, forecasts, team approvals and RFQs. Try one of those, or press “Register as buyer”.";

  function localAnswer(q) {
    q = q.toLowerCase();
    const hits = [];
    // a specific node or molecule
    nodes.forEach(f => {
      if (q.includes(f.node.toLowerCase()) || q.includes(f.molecule.split(" ")[0].toLowerCase()) || q.includes(f.form.toLowerCase()))
        hits.push(nodeLine(f));
    });
    if (hits.length) return hits.join("\n");
    // best-scoring knowledge topic
    let best = null, score = 0;
    KNOWLEDGE.forEach(k => { const n = k.keys.filter(w => q.includes(w)).length; if (n > score) { best = k; score = n; } });
    return best ? best.text : FALLBACK;
  }
  // Reference data handed to the AI when AI_CHAT is on
  const AI_CONTEXT = KNOWLEDGE.map(k => k.text).join("\n\n").slice(0, 7000);

  /* ----- UI ----- */
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt) e.textContent = txt; return e; };
  const fab = el("button", "ai-fab", "💬 Ask JollyRx");
  const panel = el("div", "ai-panel");
  const head = el("div", "ai-head");
  head.innerHTML = "<div><b>JollyRx Assistant</b><small>Ask a question or register</small></div>";
  const close = el("button", "", "×"); close.setAttribute("aria-label", "Close"); head.appendChild(close);
  const msgs = el("div", "ai-msgs");
  const form = el("form", "ai-form");
  const input = el("input"); input.placeholder = "Type a message…"; input.maxLength = 300; input.autocomplete = "off";
  form.append(input, el("button", "", "Send")); form.lastChild.type = "submit";
  panel.append(head, msgs, form);
  document.body.append(fab, panel);

  /* Attention animation: pulse + wiggle + a small teaser bubble, until the chat is opened once */
  const OPENED_KEY = "ai_opened";
  const teaser = el("button", "ai-teaser");
  teaser.type = "button";
  teaser.innerHTML = '<span>👋 Need help? Ask me or register here</span><b aria-label="Dismiss">×</b>';
  document.body.appendChild(teaser);
  function calmDown() {
    fab.classList.remove("ai-attn"); teaser.classList.remove("show");
    sessionStorage.setItem(OPENED_KEY, "1");
  }
  if (!sessionStorage.getItem(OPENED_KEY)) {
    fab.classList.add("ai-attn");
    setTimeout(() => { if (!sessionStorage.getItem(OPENED_KEY)) teaser.classList.add("show"); }, 3000);
  }
  teaser.addEventListener("click", e => {
    if (e.target.tagName === "B") { teaser.classList.remove("show"); return; }   // × just hides the bubble
    fab.click();
  });

  const say = (text, who) => { const m = el("div", "ai-m " + who, text); msgs.appendChild(m); msgs.scrollTop = msgs.scrollHeight; return m; };
  const bot = t => say(t, "bot");
  function chips(list) {
    const box = el("div", "ai-chips");
    list.forEach(([label, fn]) => { const b = el("button", "", label); b.type = "button"; b.onclick = () => { box.remove(); fn(); }; box.appendChild(b); });
    msgs.appendChild(box); msgs.scrollTop = msgs.scrollHeight;
  }

  function menu() {
    const opts = [["What is JollyRx?", () => ask("What is JollyRx?")], ["How do RFQs work?", () => ask("How do RFQs work?")]];
    if (Auth.session()) opts.unshift(["Go to formulations", () => (location.href = "catalog.html")]);
    else { opts.unshift(["Register as buyer", startReg]); opts.push(["I have an account", () => (location.href = "login.html")]); }
    chips(opts);
  }

  /* ----- Registration flow ----- */
  // Free-text wording that means "I want to register"
  const REGISTER_INTENT = /\b(regist\w*|sign\s?-?up|enrol\w*|onboard\w*|(create|open|make|need|want|get)\s+(an?\s+|my\s+)?(buyer\s+)?account|new\s+(buyer|account|user)|become\s+a\s+(buyer|member|customer)|join\s+(jollyrx|as|the))\b/i;

  // echo = text to show as the user's message (null when it is already shown)
  function startReg(echo = "Register as buyer") {
    if (Auth.session()) { bot("You are already logged in."); return; }
    reg = { step: 0, data: {} };
    if (echo) say(echo, "me");
    bot("Great, let's set up your buyer account. Type “cancel” anytime to stop.");
    prompt();
  }
  function prompt() {
    const s = STEPS[reg.step];
    bot(s.ask);
    input.type = s.key === "password" ? "password" : "text";
    input.placeholder = s.key === "password" ? "Password" : "Type here…";
    input.focus();
  }
  function endReg() { reg = null; input.type = "text"; input.placeholder = "Type a message…"; }

  function handleReg(text) {
    const s = STEPS[reg.step];
    if (/^cancel$/i.test(text)) { say("cancel", "me"); endReg(); bot("Registration cancelled."); menu(); return; }
    if (s.key === "email" && !/^\S+@\S+\.\S+$/.test(text)) { say(text, "me"); bot("That doesn't look like a valid email. Try again."); return; }
    if (s.key === "password" && text.length < 8) { say("••••", "me"); bot("Password must be at least 8 characters."); return; }
    if (s.key === "name" && text.length < 2) { say(text, "me"); bot("Please enter your full name."); return; }
    say(s.key === "password" ? "••••••••" : text, "me");
    reg.data[s.key] = text;
    if (++reg.step < STEPS.length) return prompt();
    verifyAndSubmit();
  }

  function verifyAndSubmit() {
    input.type = "text"; input.placeholder = "Type a message…"; input.disabled = true;
    bot("Last step: type the security code below, then I'll send your details to the admin for approval.");
    const holder = el("div"); msgs.appendChild(holder);
    const cap = mountCaptcha(holder);
    const go = el("div", "ai-chips"); const b = el("button", "", "Submit registration"); b.type = "button";
    go.appendChild(b); msgs.appendChild(go); msgs.scrollTop = msgs.scrollHeight;
    b.onclick = async () => {
      b.disabled = true;
      const d = reg.data;
      try {
        const res = await Auth.register(d.name, d.email, d.password, cap.payload(), d.company);
        holder.remove(); go.remove(); endReg(); input.disabled = false;
        if (res && res.pending) bot("Thanks " + d.name.split(" ")[0] + "! Your registration was sent to the admin for approval. You will get an email once approved, then you can log in and request quotes.");
        else bot("You're registered and logged in (demo mode: approval is skipped until the server is connected).");
        menu();
      } catch (err) {
        b.disabled = false; cap.reset(); bot("Sorry: " + err.message);
      }
    };
  }

  /* ----- Q&A ----- */
  async function ask(text) {
    say(text, "me");
    const wait = bot("…");
    try {
      let reply;
      if (!(CONFIG.API_BASE && CONFIG.AI_CHAT)) reply = localAnswer(text);
      else reply = (await Auth.chat(text, history, AI_CONTEXT)).reply || localAnswer(text);
      // Gemini answers exactly [REGISTER] when it understands the user wants an account
      if (/^\s*\[REGISTER\]\s*$/i.test(reply)) { wait.remove(); startReg(null); return; }
      history.push({ role: "user", content: text }, { role: "assistant", content: reply });
      wait.textContent = reply;
    } catch (err) { wait.textContent = localAnswer(text); }
    msgs.scrollTop = msgs.scrollHeight;
  }

  form.addEventListener("submit", e => {
    e.preventDefault();
    const t = input.value.trim(); input.value = "";
    if (!t) return;
    if (reg) return handleReg(t);
    if (REGISTER_INTENT.test(t)) return startReg(t);
    ask(t);
  });

  fab.onclick = () => {
    calmDown();
    panel.classList.toggle("open");
    if (panel.classList.contains("open") && !msgs.children.length) {
      bot("Hi! I'm the JollyRx assistant. I can answer questions about the platform or register you as a buyer.");
      menu();
    }
  };
  close.onclick = () => panel.classList.remove("open");
})();
