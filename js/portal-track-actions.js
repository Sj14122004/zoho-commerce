function requestedBy(o) {
  const me = Auth.session();
  if (!o.createdBy || !me || o.createdBy === me.user.email) return "";
  return " by " + esc(o.buyer_name || o.createdBy);
}

function rfqSectionsHTML(o, role) {
  return (
    quoteHTML(o, role) +
    poHTML(o) +
    paymentsHTML(o) +
    artworkHTML(o) +
    productionHTML(o) +
    vaultHTML(o)
  );
}

async function showTrack(id) {
  $("trackId").value = id;
  const out = $("trackResult");
  if (!id) {
    out.innerHTML = '<p class="sub">Enter an ID from your <a href="#orders">order history</a>.</p>';
    return;
  }
  const [all, team] = await Promise.all([
    loadOrders(true),
    Auth.team().catch(() => ({ me: { role: "owner" } }))
  ]);
  const role = (team.me && team.me.role) || "owner";
  const o = all.find((x) => x.id.toUpperCase() === id.toUpperCase());
  if (!o) {
    out.innerHTML = `<div class="empty">No request “${esc(id)}” found in your account.</div>`;
    return;
  }
  markSeen(o);
  updateBell(all);
  const k = kindOf(o),
    p = product(o.node),
    steps = STEPS[k],
    reached = stepIndex(o);
  const title =
    k === "sourcing"
      ? esc((o.details || {}).molecule || "Sourcing request")
      : `${esc(o.node)} · ${esc(p ? p.molecule + ", " + p.form : "")}${
          o.qty
            ? " ·" + " " + esc(Number(o.qty).toLocaleString()) + " " + esc(p ? p.unit : "units")
            : ""
        }`;
  out.innerHTML =
    `<div class="track-card" id="printArea">
    <div class="track-top">
      <div><h3>${esc(o.id)} <span class="kind kind-${k}">${KINDS[k]}</span></h3><p class="sub"` +
    ` style="margin:4px 0 0">${title}</p></div>
      <div class="track-actions">${badge(o.status)}<button class="btn btn-ghost no-print"` +
    ` id="printBtn">⬇ PDF / Print</button></div>
    </div>
    ${
      isStopped(o)
        ? ""
        : `<div class="steps">${steps
            .map((s, i) => `<div` + ` class="${i <= reached ? "done" : ""}">${s}</div>`)
            .join("")}</div>`
    }
    ${
      o.belowMoq
        ? `<p class="warn-note">↓ Below-MOQ quantity requested – the plant must` +
          ` approve it and a surcharge may apply.</p>`
        : ""
    }
    <dl class="rfq-meta">
      <dt>Requested</dt><dd>${fmtTime(o.created)}${requestedBy(o)}</dd>
      ${
        k === "rfq"
          ? `<dt>Target market</dt><dd>${esc(o.market || "—")}</dd>
      <dt>Required by</dt><dd>${o.deliveryBy ? fmtDate(o.deliveryBy) : "—"}</dd>
      <dt>Documents</dt><dd>${esc((o.docs || []).join(", ") || "—")}</dd>
      ${o.notes ? `<dt>Notes</dt><dd>${esc(o.notes)}</dd>` : ""}`
          : detailsHTML(o)
      }
    </dl>
    ${k === "rfq" ? rfqSectionsHTML(o, role) : ""}
    ${
      k === "rfq" && ["Dispatched", "Delivered"].includes(o.status)
        ? `<p class="no-print` +
          ` complaint-cta">Problem with this delivery? <button class="link-btn"` +
          ` id="complainBtn" style="display:inline">Report a quality issue →</button></p>`
        : ""
    }
    ${threadHTML(o)}
    ${
      o.status === "Accepted" && !o.po
        ? `<p class="ok-note">✔ Accepted${
            o.acceptedBy ? " by" + " " + esc(o.acceptedBy) : ""
          }${o.ndaAcceptedAt ? " · NDA accepted " + fmtTime(o.ndaAcceptedAt) : ""}.</p>`
        : ""
    }
    <h4 style="margin:22px 0 12px;color:var(--navy)">History</h4>
    <ul class="timeline">${o.history
      .slice()
      .reverse()
      .map(
        (h) =>
          `<li><b>${esc(h.status)}</b>` +
          `<time>${fmtTime(h.at)}</time>${h.note ? `<div>${esc(h.note)}</div>` : ""}</li>`
      )
      .join("")}</ul>
    ${
      demoCanAdvance(o)
        ? `<p class="demo-note no-print">Demo mode has no admin server. <button` +
          ` class="link-btn" id="demoNext" style="display:inline">Simulate the admin's next` +
          ` step →</button></p>`
        : ""
    }
  </div>`;
  wireTrack(o);
}

function wireTrack(o) {
  calcLanded();
  document
    .querySelectorAll("#trackResult .landed input")
    .forEach((i) => i.addEventListener("input", calcLanded));
  $("printBtn").onclick = () => window.print();
  const again = () => setTimeout(() => showTrack(o.id), 900);
  const act = async (fn, m) => {
    try {
      const r = await fn();
      say(m, r.message, true);
      again();
    } catch (err) {
      if (!handleAuthError(err)) say(m, err.message, false);
    }
  };
  if ($("demoNext"))
    $("demoNext").onclick = () => {
      Auth.demoAdvance(o.id);
      showTrack(o.id);
    };
  if ($("ndaLink"))
    $("ndaLink").onclick = (e) => {
      e.preventDefault();
      alert(
        "JollyRx Mutual NDA (summary)\n\n1. Plant identity, address, licence and pricing shared" +
          " after acceptance are confidential.\n" +
          "2. The buyer will not contact the plant directly to bypass JollyRx for 24 months.\n" +
          "3. Information is used only to evaluate and execute this supply.\n4. Obligations" +
          " last 3 years from acceptance."
      );
    };
  const m = $("decideMsg");
  if ($("acceptBtn")) {
    $("acceptBtn").onclick = () => {
      if (!$("ndaTick").checked)
        return say(m, "Please tick the NDA box to accept the quote.", false);
      act(() => Auth.respondQuote(o.id, "accept", { nda: true }), m);
    };
    $("counterBtn").onclick = () => {
      const f = $("counterForm");
      f.hidden = !f.hidden;
      if (!f.hidden) f.elements.target_price.focus();
    };
    $("counterForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.target.elements;
      act(
        () =>
          Auth.respondQuote(o.id, "counter", {
            target_price: Number(f.target_price.value),
            lead_time: f.lead_time.value.trim(),
            message: f.message.value.trim()
          }),
        m
      );
    });
    $("declineBtn").onclick = () => {
      const reason = prompt("Optional: why are you declining? (price, lead time, …)");
      if (reason === null) return;
      act(() => Auth.respondQuote(o.id, "decline", { reason }), m);
    };
  }
  if ($("approveBtn")) {
    $("approveBtn").onclick = () => act(() => Auth.respondQuote(o.id, "approve", { nda: true }), m);
    $("rejectApprBtn").onclick = () => {
      const reason = prompt("Why are you rejecting this approval? (optional)");
      if (reason === null) return;
      act(() => Auth.respondQuote(o.id, "reject-approval", { reason }), m);
    };
  }
  $("threadForm").addEventListener("submit", (e) => {
    e.preventDefault();
    act(() => Auth.sendMessage(o.id, e.target.elements.text.value), $("threadMsg"));
  });
  if ($("awForm"))
    $("awForm").addEventListener("submit", (e) => {
      e.preventDefault();
      act(
        () =>
          Auth.artwork(
            o.id,
            "submit",
            e.target.elements.url.value.trim(),
            e.target.elements.note.value.trim()
          ),
        $("awMsg")
      );
    });
  if ($("awApprove")) {
    $("awApprove").onclick = () =>
      act(() => Auth.artwork(o.id, "approve", "", $("awNote").value.trim()), $("awMsg"));
    $("awChanges").onclick = () =>
      act(() => Auth.artwork(o.id, "changes", "", $("awNote").value.trim()), $("awMsg"));
  }
  if ($("complainBtn"))
    $("complainBtn").onclick = () =>
      openRequest("complaint", o.node, {
        rfq_id: o.id,
        batches: (o.batches || []).map((b) => b.no)
      });
  if ($("poForm"))
    $("poForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.target.elements;
      act(
        () =>
          Auth.createPO(o.id, {
            number: f.number.value.trim(),
            terms: f.terms.value,
            plan: f.plan.value,
            address: f.address.value.trim(),
            billing: f.billing.value.trim()
          }),
        $("poMsg")
      );
    });
}

function calcLanded() {
  const out = $("lcOut");
  if (!out) return;
  const goods = Number(out.dataset.goods),
    qty = Number(out.dataset.qty),
    cur = out.dataset.cur;
  const freight = +$("lcFreight").value || 0,
    ins = ((+$("lcIns").value || 0) / 100) * goods;
  const cif = goods + freight + ins,
    duty = ((+$("lcDuty").value || 0) / 100) * cif,
    other = +$("lcOther").value || 0;
  const total = cif + duty + other;
  out.innerHTML =
    `CIF value ${money(cif.toFixed(2), cur)} + duty` +
    ` ${money(duty.toFixed(2), cur)} + other ${money(other.toFixed(2), cur)}
    = <b>Landed cost ${money(total.toFixed(2), cur)}</b> · ` +
    `<b>${money((total / qty).toFixed(4), cur)} per unit</b>`;
}
