Object.assign(Auth, {
  async team() {
    if (DEMO) {
      const t = Auth._team(),
        s = Auth.session();
      return {
        company: {
          name: Auth._demoUser(s.user.email).company || Auth.displayName() + "'s company",
          limit: t.limit || 0
        },
        members: [
          { name: Auth.displayName(), email: s.user.email, role: Auth.demoRole() },
          ...(t.members || [])
        ],
        invites: t.invites || [],
        me: { role: Auth.demoRole() }
      };
    }
    return Auth._authed("/team", {});
  },
  async invite(email, role) {
    if (DEMO) {
      if (Auth.demoRole() !== "owner")
        throw new Error("Only the account owner can invite colleagues.");
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("Enter a valid email.");
      const t = Auth._team();
      t.invites = (t.invites || [])
        .filter((i) => i.email !== email)
        .concat({ email, role, at: new Date().toISOString() });
      Auth._team(t);
      return { message: `Demo mode: invitation recorded for ${email} (no email server).` };
    }
    return Auth._authed("/team/invite", { email, role });
  },
  async setLimit(limit) {
    if (DEMO) {
      if (Auth.demoRole() !== "owner")
        throw new Error("Only the account owner can change the approval limit.");
      const t = Auth._team();
      t.limit = Math.max(0, Math.round(Number(limit) || 0));
      Auth._team(t);
      return {
        message: t.limit
          ? `Quotes above ${t.limit.toLocaleString("en-US")} now need approval.`
          : "Approval limit removed."
      };
    }
    return Auth._authed("/team/limit", { limit });
  },
  demoRole(set) {
    if (set) localStorage.setItem("demo_role", set);
    return DEMO
      ? localStorage.getItem("demo_role") || "owner"
      : (Auth.session() && Auth.session().user.role) || "owner";
  },

  demoAdvance(id) {
    const log = Auth._log(),
      o = log.find((x) => x.id === id);
    if (!o) return;
    const f = findNode(o.node),
      now = Date.now(),
      at = (m = 0) => new Date(now + m).toISOString();
    const step = (st, note, m) => {
      o.status = st;
      o.history.push({ status: st, at: at(m), note });
    };
    const kind = o.kind || "rfq";
    const last = (o.thread || []).slice(-1)[0];
    if (last && last.from === "buyer") {
      o.thread.push({
        from: "admin",
        name: "JollyRx team",
        text: "Thanks – we've checked with the plant and will confirm by email today.",
        at: at()
      });
      Auth._log(log);
      return;
    }
    if (["Artwork received", "Changes requested"].includes(o.artworkStatus)) {
      o.artwork.push({
        type: "proof",
        version: o.artwork.filter((a) => a.type === "proof").length + 1,
        url: "demo",
        note: "Print proof on 10x10 blister foil.",
        by: "JollyRx team",
        at: at()
      });
      o.artworkStatus = "Proof sent";
      Auth._log(log);
      return;
    }
    const due =
      o.po && (o.po.milestones || []).find((m) => m.status !== "paid" && Auth.milestoneDue(o, m));
    if (due) {
      if (due.status === "pending") {
        due.status = "invoiced";
        due.invoiceUrl = "demo";
        due.invoicedAt = at();
      } else {
        due.status = "paid";
        due.paidAt = at();
      }
      Auth._log(log);
      return;
    }
    if (kind === "rfq") {
      const basePrice = f && f.form === "Injectables" ? 0.42 : 0.021;
      const quote = (price, v) => ({
        version: v,
        price,
        currency: "USD",
        leadTime: f ? f.leadTime : "6 weeks",
        validUntil: new Date(now + 30 * 864e5).toISOString().slice(0, 10),
        incoterm: "FOB",
        at: at()
      });
      if (o.status === "Submitted" || o.status === "Under review") {
        if (o.status === "Submitted")
          step("Under review", "Checking capacity with the plant.", -60000);
        o.quote = quote(basePrice, 1);
        step("Quoted", "Price includes primary packaging.");
      } else if (o.status === "Negotiating") {
        const ask = o.counters.at(-1).price,
          revised = +((o.quote.price + ask) / 2).toFixed(4);
        (o.quotes = o.quotes || []).push(o.quote);
        o.quote = quote(revised, o.quote.version + 1);
        step("Quoted", `Revised offer – we met you halfway at ${revised}.`);
      } else if (o.status === "Accepted") {
        o.vault = [
          {
            name: "GMP certificate",
            url: "demo",
            expiry: f && f.quality ? f.quality.gmpExpiry : ""
          },
          { name: "Certificate of Analysis (COA)", url: "demo", expiry: "" },
          { name: "Plant identity & NDA counter-signed", url: "demo", expiry: "" }
        ];
        o.history.push({ status: "Accepted", at: at(), note: "Documents released to your vault." });
      } else {
        const PROD = [
          "PO issued",
          "Tech transfer",
          "Exhibit batch",
          "Commercial batch",
          "QC release",
          "Dispatched",
          "Delivered"
        ];
        const i = PROD.indexOf(o.status);
        if (i < 0 || i === PROD.length - 1) return;
        const next = PROD[i + 1];
        if (["Exhibit batch", "Commercial batch"].includes(next)) {
          (o.batches = o.batches || []).push({
            no:
              (next === "Exhibit batch" ? "EXB-" : "CMB-") +
              Math.floor(1000 + Math.random() * 9000),
            qty: next === "Exhibit batch" ? Math.round(o.qty * 0.1) : o.qty,
            stage: next,
            coa: "demo",
            at: at()
          });
        }
        step(
          next,
          {
            "Tech transfer": "Process and methods transferred.",
            "Exhibit batch": "Exhibit batch manufactured – CoA attached.",
            "Commercial batch": "Commercial batch manufactured – CoA attached.",
            "QC release": "QC released the batch.",
            Dispatched: "Shipped – AWB shared by email.",
            Delivered: "Delivered to your warehouse."
          }[next]
        );
      }
    } else {
      const FLOW = {
        sample: ["Submitted", "Approved", "Dispatched", "Delivered"],
        audit: ["Submitted", "Scheduled", "Completed"],
        sourcing: ["Submitted", "Searching", "Match found"],
        complaint: ["Submitted", "Investigating", "CAPA in progress", "Closed"],
        forecast: ["Submitted", "Confirmed"]
      }[kind];
      const i = FLOW.indexOf(o.status);
      if (i < 0 || i === FLOW.length - 1) return;
      step(
        FLOW[i + 1],
        {
          Approved: "Sample approved.",
          Dispatched: "Courier booked.",
          Delivered: "Sample delivered.",
          Scheduled: "Audit scheduled – agenda emailed.",
          Completed: "Audit completed – report in your inbox.",
          Searching: "Checking our partner plants.",
          "Match found": "A partner plant can make this – we'll send a quote.",
          Investigating: "QA is reviewing the retained samples and batch record.",
          "CAPA in progress":
            "Root cause: foil sealing temperature drift. CAPA: sealing parameters re-validated.",
          Closed: "CAPA verified effective. Replacement stock credited.",
          Confirmed: "Capacity reserved for the quantities you shared."
        }[FLOW[i + 1]] || ""
      );
    }
    Auth._log(log);
  },

  _log(set) {
    if (set) {
      localStorage.setItem("rfq_log", JSON.stringify(set));
      return set;
    }
    return JSON.parse(localStorage.getItem("rfq_log") || "[]");
  },
  _team(set) {
    const k = "demo_team:" + (Auth.session() ? Auth.session().user.email : "");
    if (set) {
      localStorage.setItem(k, JSON.stringify(set));
      return set;
    }
    return JSON.parse(localStorage.getItem(k) || "{}");
  },
  _id: (p) => p + "-" + Math.random().toString(36).slice(2, 8).toUpperCase()
});
