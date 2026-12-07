Object.assign(Auth, {
  async submitRFQ(payload, captcha) {
    if (DEMO) {
      const now = new Date().toISOString(),
        ids = [],
        log = Auth._log();
      for (const it of payload.items) {
        const f = findNode(it.masked_node_id),
          below = f && it.target_qty < f.moqQty;
        if (below && !payload.below_moq_ok)
          throw new Error(
            `${f.node}: minimum order is ${f.moqQty.toLocaleString()}.` +
              ` Tick “request below MOQ” to ask for an exception.`
          );
        const id = Auth._id("RFQ");
        log.unshift({
          id,
          kind: "rfq",
          node: it.masked_node_id,
          qty: it.target_qty,
          belowMoq: !!below,
          buyer_name: payload.buyer_name,
          market: payload.market,
          deliveryBy: payload.delivery_by,
          docs: payload.docs,
          notes: payload.notes,
          email: Auth.session().user.email,
          createdBy: Auth.session().user.email,
          status: "Submitted",
          created: now,
          history: [
            {
              status: "Submitted",
              at: now,
              note: below ? "Below-MOQ quantity requested – subject to approval / surcharge." : ""
            }
          ]
        });
        ids.push(id);
      }
      Auth._log(log);
      return { ok: true, id: ids[0], ids };
    }
    return Auth._post("/rfq", { ...payload, ...captcha }, Auth.session().token);
  },
  async createRequest(kind, node, details) {
    if (DEMO) {
      const now = new Date().toISOString(),
        log = Auth._log();
      if (kind === "sample" && !(details.qty >= 1 && details.qty <= 1000))
        throw new Error("Sample quantity must be between 1 and 1,000 units.");
      if (kind === "sourcing" && String(details.molecule || "").trim().length < 2)
        throw new Error("Enter the molecule you need.");
      if (kind === "complaint" && String(details.description || "").trim().length < 10)
        throw new Error("Describe the problem (at least 10 characters).");
      if (kind === "forecast" && !(details.months || []).some((m) => m.qty > 0))
        throw new Error("Enter the quantity you expect for at least one month.");
      const id = Auth._id(
        { sample: "SMP", audit: "AUD", sourcing: "SRC", complaint: "CMP", forecast: "FCT" }[kind]
      );
      const qty =
        kind === "sample"
          ? Number(details.qty)
          : kind === "forecast"
            ? details.months.reduce((a, m) => a + m.qty, 0)
            : 0;
      if (kind === "sample") delete details.qty;
      log.unshift({
        id,
        kind,
        node: node || "",
        qty,
        buyer_name: Auth.displayName(),
        email: Auth.session().user.email,
        createdBy: Auth.session().user.email,
        status: "Submitted",
        created: now,
        history: [{ status: "Submitted", at: now, note: "" }],
        details
      });
      Auth._log(log);
      return { ok: true, id };
    }
    return Auth._authed("/request", { kind, node, details });
  },
  async respondQuote(id, decision, extra = {}) {
    if (DEMO) {
      const log = Auth._log(),
        o = log.find((x) => x.id === id),
        now = new Date().toISOString();
      if (!o) throw new Error("RFQ not found.");
      const push = (st, note) => {
        o.status = st;
        o.history.push({ status: st, at: now, note });
      };
      const role = Auth.demoRole(),
        limit = Auth._team().limit || 0,
        me = Auth.displayName();
      if (decision === "counter") {
        if (o.status !== "Quoted") throw new Error("You can only negotiate a quote that is open.");
        if (!(Number(extra.target_price) > 0)) throw new Error("Enter your target unit price.");
        (o.counters = o.counters || []).push({
          price: Number(extra.target_price),
          leadTime: extra.lead_time || "",
          message: extra.message || "",
          at: now,
          by: me
        });
        push(
          "Negotiating",
          `Counter-offer: ${o.quote.currency} ${extra.target_price}/unit${
            extra.lead_time ? "," + " " + extra.lead_time : ""
          }`
        );
      } else if (decision === "accept") {
        if (o.status !== "Quoted") throw new Error("Only an open quote can be accepted.");
        if (Auth.quoteExpired(o))
          throw new Error("This quote has expired. Ask for a revised quote.");
        if (!extra.nda) throw new Error("Please accept the NDA to continue.");
        o.ndaAcceptedAt = now;
        const value = Math.round(o.quote.price * o.qty * 100) / 100;
        if (role === "buyer" && limit > 0 && value > limit) {
          o.approval = { requestedBy: me, value, at: now };
          push(
            "Awaiting approval",
            `Value ${o.quote.currency} ${value.toLocaleString("en-US")} is above your company's` +
              ` limit – sent for approval.`
          );
        } else {
          o.acceptedBy = me;
          push("Accepted", "Quote accepted by " + me + ". NDA accepted.");
        }
      } else if (decision === "approve" || decision === "reject-approval") {
        if (o.status !== "Awaiting approval") throw new Error("Nothing to approve.");
        if (role === "buyer") throw new Error("Only an approver or the account owner can do this.");
        if (decision === "approve") {
          o.acceptedBy = o.approval.requestedBy;
          push("Accepted", "Approved by " + me + ". NDA accepted.");
        } else
          push("Quoted", "Approval rejected by " + me + (extra.reason ? ": " + extra.reason : ""));
      } else if (decision === "decline") {
        if (!["Quoted", "Negotiating"].includes(o.status))
          throw new Error("Only an open quote can be declined.");
        push("Declined", extra.reason || "");
      }
      Auth._log(log);
      return {
        message: {
          Negotiating: "Counter-offer sent. You'll be emailed when the revised quote arrives.",
          "Awaiting approval":
            "Sent to your company's approver – the quote is above your approval limit.",
          Accepted: "Quote accepted. Next step: create a purchase order.",
          Declined: "Quote declined.",
          Quoted: "Approval rejected – the quote is open again."
        }[o.status],
        order: o
      };
    }
    return Auth._authed("/rfq/respond", { id, decision, ...extra });
  },
  async createPO(id, po) {
    if (DEMO) {
      const log = Auth._log(),
        o = log.find((x) => x.id === id),
        now = new Date().toISOString();
      if (!o || o.status !== "Accepted")
        throw new Error("A purchase order can only be raised on an accepted quote.");
      if (!po.number) throw new Error("Enter your PO number.");
      if (!po.terms) throw new Error("Choose payment terms.");
      if ((po.address || "").length < 10) throw new Error("Enter the full delivery address.");
      const value = Math.round(o.quote.price * o.qty * 100) / 100;
      o.po = {
        ...po,
        at: now,
        by: Auth.displayName(),
        value,
        currency: o.quote.currency,
        milestones: Auth._milestones(po.plan, po.terms, value)
      };
      o.status = "PO issued";
      o.history.push({ status: "PO issued", at: now, note: `PO ${po.number} · ${po.terms}` });
      Auth._log(log);
      return { message: `PO ${po.number} sent. Production updates will appear here.`, order: o };
    }
    return Auth._authed("/rfq/po", { id, ...po });
  },
  quoteExpired: (o) =>
    !!(o.quote && o.quote.validUntil && new Date(o.quote.validUntil + "T23:59:59") < new Date()),

  async sendMessage(id, text) {
    text = String(text || "").trim();
    if (DEMO) {
      if (text.length < 2) throw new Error("Write a message first.");
      const log = Auth._log(),
        o = log.find((x) => x.id === id);
      if (!o) throw new Error("Request not found.");
      (o.thread = o.thread || []).push({
        from: "buyer",
        name: Auth.displayName(),
        text,
        at: new Date().toISOString()
      });
      Auth._log(log);
      return { message: "Message sent.", order: o };
    }
    return Auth._authed("/request/message", { id, text });
  },
  async artwork(id, action, url, note) {
    if (DEMO) {
      const log = Auth._log(),
        o = log.find((x) => x.id === id),
        now = new Date().toISOString();
      if (!o) throw new Error("Order not found.");
      if (!Auth.ARTWORK_OPEN.includes(o.status))
        throw new Error("Artwork can be shared after the quote is accepted and before QC release.");
      const list = (o.artwork = o.artwork || []);
      if (action === "submit") {
        if (!/^https:\/\//.test(url || ""))
          throw new Error(
            "Paste a https:// link to the artwork file (Drive, WorkDrive, Dropbox…)."
          );
        list.push({
          type: "artwork",
          version: list.filter((a) => a.type === "artwork").length + 1,
          url,
          note,
          by: Auth.displayName(),
          at: now
        });
        o.artworkStatus = "Artwork received";
      } else {
        if (o.artworkStatus !== "Proof sent")
          throw new Error("There is no proof waiting for your review.");
        if (action === "changes" && String(note || "").trim().length < 3)
          throw new Error("Describe the changes you need.");
        list.push({
          type: action === "approve" ? "approval" : "changes",
          note,
          by: Auth.displayName(),
          at: now
        });
        o.artworkStatus = action === "approve" ? "Approved" : "Changes requested";
      }
      Auth._log(log);
      return {
        message: {
          "Artwork received": "Artwork sent. The plant will share a print proof for your approval.",
          Approved: "Proof approved – packaging goes to print.",
          "Changes requested": "Change request sent."
        }[o.artworkStatus],
        order: o
      };
    }
    return Auth._authed("/rfq/artwork", { id, action, url, note });
  },
  ARTWORK_OPEN: ["Accepted", "PO issued", "Tech transfer", "Exhibit batch", "Commercial batch"],
  ORDER_STAGES: [
    "PO issued",
    "Tech transfer",
    "Exhibit batch",
    "Commercial batch",
    "QC release",
    "Dispatched",
    "Delivered"
  ],
  milestoneDue: (o, m) =>
    Auth.ORDER_STAGES.indexOf(o.status) >= Auth.ORDER_STAGES.indexOf(m.trigger),
  _milestones(plan, terms, value) {
    const rows =
      plan === "30-40-30"
        ? [
            ["Advance", 30, "PO issued"],
            ["After QC release", 40, "QC release"],
            ["On delivery", 30, "Delivered"]
          ]
        : terms === "Advance payment"
          ? [["Advance", 100, "PO issued"]]
          : terms === "LC at sight"
            ? [["LC at sight (on dispatch)", 100, "Dispatched"]]
            : [[terms + " after delivery", 100, "Delivered"]];
    return rows.map(([label, pct, trigger]) => ({
      label,
      pct,
      trigger,
      amount: Math.round(value * pct) / 100,
      status: "pending"
    }));
  }
});
