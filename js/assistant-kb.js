const AssistantKB = (function () {
  const nodes = typeof FORMULATIONS !== "undefined" ? FORMULATIONS : [];
  const nodeLine = (f) => `${f.node}: ${f.molecule}, ${f.form}, ${f.cert}, MOQ ${f.moq}`;
  const KNOWLEDGE = [
    {
      keys: ["jollyrx", "about", "platform", "do you do", "who are"],
      text:
        "JollyRx is a B2B pharmaceutical contract-manufacturing platform. It connects" +
        " buyers with certified plants while keeping each plant's identity confidential, using" +
        " masked Node IDs."
    },
    {
      keys: [
        "formulation",
        "product",
        "available",
        "list",
        "catalog",
        "molecule",
        "medicine",
        "drug",
        "nodes"
      ],
      text: "Available formulations:\n" + nodes.map(nodeLine).join("\n")
    },
    {
      keys: ["regist", "sign up", "signup", "account", "join", "approval", "approve"],
      text:
        "Registration: press “Register as buyer”, give your name, work email, company, phone" +
        " number and a password. Your details go to the JollyRx admin for approval. After approval you get" +
        " an email and can log in."
    },
    {
      keys: ["login", "log in", "sign in"],
      text:
        "You can log in only after the admin has approved your registration. Use the Log in" +
        " button on the formulations page."
    },
    {
      keys: ["forgot", "reset", "password", "otp", "lost", "can't log", "cannot log"],
      text:
        "Forgot your password? On the login page press “Forgot password?”, enter your" +
        " email, and we'll email you a 6-digit code. Enter the code and your new password." +
        " Direct link: login.html#forgot"
    },
    {
      keys: [
        "rfq",
        "quote",
        "quotation",
        "order",
        "buy",
        "purchase",
        "price",
        "pricing",
        "cost",
        "cart"
      ],
      text:
        "There is no retail pricing or cart. Log in, choose a formulation, press “Request" +
        " Quote (RFQ)”, and enter your name and target quantity. The inquiry is logged against" +
        " the Node ID and the admin is emailed."
    },
    {
      keys: ["moq", "minimum", "quantity"],
      text:
        "Minimum order quantities:\n" +
        nodes.map((f) => `${f.node}: ${f.moq}`).join("\n") +
        "\nThe RFQ form starts at the MOQ but you can type any quantity." +
        " To go below it, tick “Request below MOQ” – the admin checks with the plant" +
        " (a surcharge may apply). For a few hundred units, request a sample instead."
    },
    {
      keys: ["sample", "trial", "test batch", "small quantity"],
      text:
        "Open a product's details and press “Request sample” – up to 1,000 units for" +
        " analytical testing, stability, bioequivalence or a regulatory filing. Track it under" +
        " Orders (ID starts with SMP-)."
    },
    {
      keys: [
        "audit",
        "inspect",
        "visit",
        "quality profile",
        "warning letter",
        "recall",
        "inspection"
      ],
      text:
        "Each product's details show a quality profile: inspections, warning letters," +
        " recalls, import alerts, customer audits and GMP expiry. You can also press “Request" +
        " audit” (on-site, remote or questionnaire) – ID starts with AUD-."
    },
    {
      keys: [
        "can't find",
        "cannot find",
        "not listed",
        "sourcing",
        "other molecule",
        "new molecule",
        "source"
      ],
      text:
        "Can't find your molecule? Use “Post a sourcing request” under the products. Give" +
        " the molecule, strength, form, volume and market – the team checks partner plants and" +
        " replies (ID starts with SRC-)."
    },
    {
      keys: ["negotiat", "counter", "lower price", "discount", "revised"],
      text:
        "On an open quote press “Negotiate” and enter your target unit price and lead time." +
        " The admin sends a revised quote (v2, v3…); earlier versions stay visible. Quotes" +
        " expire on their “valid until” date."
    },
    {
      keys: ["purchase order", "po ", "payment terms", "invoice"],
      text:
        "After you accept a quote, the Track page shows a “Create purchase order” form:" +
        " your PO number, payment terms (Advance, LC at sight, Net 30, Net 60) and delivery" +
        " address."
    },
    {
      keys: ["production", "batch", "tech transfer", "exhibit", "dispatch", "shipment", "tracking"],
      text:
        "After the PO, Track shows production: tech transfer → exhibit batch → commercial" +
        " batch → QC release → dispatched → delivered," +
        " with batch numbers and a CoA for each batch."
    },
    {
      keys: ["team", "colleague", "invite", "approver", "approval limit", "role"],
      text:
        "Under My account → Company team the owner can invite colleagues as buyer or" +
        " approver and set an approval limit. A buyer accepting a quote above the limit sends" +
        " it to an approver first."
    },
    {
      keys: ["eligib", "country", "register in", "export to", "kenya", "nigeria", "peru", "uae"],
      text:
        "Pick a target country above the product list to see which nodes meet its rules" +
        " (e.g. WHO-GMP or EU-GMP needs); tick “Only eligible nodes” to filter." +
        " It's guidance – always confirm with the regulator."
    },
    {
      keys: ["csv", "upload", "spreadsheet", "excel"],
      text:
        "Press “Upload RFQ list (CSV)” and choose a file with one product per line:" +
        " node,quantity (for example NODE-BD-01,500000). You can keep several named RFQ lists" +
        " in the bottom bar."
    },
    {
      keys: ["vault", "my documents", "download"],
      text:
        "Once you accept a quote with the NDA, plant documents (GMP certificate, CoA," +
        " licences) are released to the Document vault on the Track page, with expiry dates."
    },
    {
      keys: ["message", "chat with", "ask the team", "talk to", "thread"],
      text:
        "Every request has its own message thread: open it under Track and use “Messages" +
        " with JollyRx”. The team replies there and by email."
    },
    {
      keys: ["milestone", "payment", "pay ", "invoice", "advance", "installment", "instalment"],
      text:
        "When you create a PO you can pay as per the terms or in milestones: 30% advance," +
        " 40% after QC release, 30% on delivery. The Track page shows each milestone as" +
        " upcoming, due, invoiced or paid, with the invoice link."
    },
    {
      keys: ["artwork", "label", "carton", "packaging design", "proof", "leaflet"],
      text:
        "After you accept a quote, share your packaging artwork link on the Track page. The" +
        " plant sends a print proof; you approve it or request changes before anything is printed."
    },
    {
      keys: [
        "complaint",
        "defect",
        "problem with",
        "damaged",
        "deviation",
        "capa",
        "quality issue"
      ],
      text:
        "If a delivery has a problem, open the order under Track and press “Report a" +
        " quality issue” (batch, severity, description). QA investigates with the plant and" +
        " posts the root cause and CAPA – ID starts with CMP-."
    },
    {
      keys: ["forecast", "reserve capacity", "plan ahead", "next months", "future demand"],
      text:
        "Open a product's details and press “Share forecast” to give your expected" +
        " quantities for the next 6 months. The plant confirms the capacity it can reserve – no" +
        " commitment until you send an RFQ (ID starts with FCT-)."
    },
    {
      keys: ["dashboard", "chart", "statistics", "summary"],
      text:
        "My account has a dashboard: total, open and waiting requests, purchase orders, a" +
        " requests-by-status chart and requests per month."
    },
    {
      keys: ["cert", "gmp", "schedule m", "quality", "compliance"],
      text: "Certifications:\n" + nodes.map((f) => `${f.node}: ${f.cert}`).join("\n")
    },
    {
      keys: [
        "plant",
        "factory",
        "address",
        "licen",
        "real name",
        "confidential",
        "mask",
        "identity",
        "who makes"
      ],
      text:
        "Plant names, addresses and licence numbers are confidential and are never shown on" +
        " the website or by this assistant. The admin team shares them only after an RFQ is" +
        " qualified."
    },
    {
      keys: ["compare", "comparison", "difference", "versus", "vs"],
      text:
        "Tick “Compare” on 2–3 product cards, then press Compare in the bar at the bottom" +
        " to see molecule, certification, MOQ, pharmacopeia, dossier, lead time, capacity and" +
        " audit date side by side."
    },
    {
      keys: ["rfq list", "multiple", "bulk", "several", "many products", "cart"],
      text:
        "Use “+ Add to RFQ list” on any product, then press “Request quotes”" +
        " in the bottom bar to send one request for all of them." +
        " Each product gets its own RFQ ID."
    },
    {
      keys: ["document", "coa", "dossier", "ctd", "stability", "specification", "certificate"],
      text:
        "In the RFQ form you can request documents: COA, GMP certificate, CTD dossier," +
        " stability data and product specification. Dossier status per node: " +
        nodes.map((f) => `${f.node} – ${f.dossier}`).join("; ") +
        "."
    },
    {
      keys: ["accept", "decline", "nda", "quote received", "landed", "freight", "duty"],
      text:
        "When the admin sends a quote, open it under Track. You'll see unit price, lead" +
        " time and validity, a landed-cost calculator (freight, insurance, duty), and Accept" +
        " (with NDA) or Decline buttons."
    },
    {
      keys: ["lead time", "delivery", "capacity", "how fast", "how long"],
      text:
        "Lead times and capacity:\n" +
        nodes.map((f) => `${f.node}: ${f.leadTime}, ${f.capacity}`).join("\n")
    },
    {
      keys: ["contact", "email", "phone", "support", "admin"],
      text: "After you register or send an RFQ, the JollyRx admin team contacts you by email."
    }
  ];
  const FALLBACK =
    "I can help with: what JollyRx is, formulations, MOQ, samples, audits, sourcing, quotes and" +
    " POs, payments, artwork, complaints, forecasts, team approvals and RFQs. Try one of those," +
    " or press “Register as buyer”.";

  function localAnswer(q) {
    q = q.toLowerCase();
    const hits = [];
    nodes.forEach((f) => {
      if (
        q.includes(f.node.toLowerCase()) ||
        q.includes(f.molecule.split(" ")[0].toLowerCase()) ||
        q.includes(f.form.toLowerCase())
      )
        hits.push(nodeLine(f));
    });
    if (hits.length) return hits.join("\n");
    let best = null,
      score = 0;
    KNOWLEDGE.forEach((k) => {
      const n = k.keys.filter((w) => q.includes(w)).length;
      if (n > score) {
        best = k;
        score = n;
      }
    });
    return best ? best.text : FALLBACK;
  }
  const AI_CONTEXT = KNOWLEDGE.map((k) => k.text)
    .join("\n\n")
    .slice(0, 7000);

  return { localAnswer, AI_CONTEXT };
})();
