$("trackForm").addEventListener("submit", (e) => {
  e.preventDefault();
  location.hash = "track/" + encodeURIComponent($("trackId").value.trim().toUpperCase());
});

function stepIndex(o) {
  const k = kindOf(o),
    st = o.status;
  if (k === "forecast" && st === "Partially confirmed") return 1;
  if (k !== "rfq") return STEPS[k].indexOf(st);
  if (st === "Submitted" || st === "Under review") return 0;
  if (["Quoted", "Negotiating", "Awaiting approval"].includes(st)) return 1;
  if (PRODUCTION.includes(st)) return 4;
  return STEPS.rfq.indexOf(st);
}

function quoteHTML(o, role) {
  const q = o.quote;
  if (!q) return "";
  const goods = q.price * o.qty,
    expired = Auth.quoteExpired(o);
  const old = (o.quotes || []).slice().reverse();
  let action = "";
  if (o.status === "Quoted" && expired) {
    action =
      `<p class="warn-note">⏰ This quote expired on ${fmtDate(q.validUntil)}. <a` +
      ` href="#contact">Ask the admin for a revised quote</a>.</p>`;
  } else if (o.status === "Quoted") {
    action =
      `<div class="decide no-print">
      <label class="check nda"><input type="checkbox" id="ndaTick"> I agree to the JollyRx <a` +
      ` href="#" id="ndaLink">Non-Disclosure Agreement</a>: plant details shared after` +
      ` acceptance stay confidential.</label>
      <div class="decide-btns">
        <button class="btn btn-primary" id="acceptBtn">Accept quote</button>
        <button class="btn btn-ghost" id="counterBtn">Negotiate</button>
        <button class="btn btn-ghost" id="declineBtn">Decline</button>
      </div>
      <form class="counter-form" id="counterForm" hidden>
        <div class="two">
          <label>Target unit price (${esc(q.currency)})<input type="number" name="target_price"` +
      ` min="0" step="0.0001" required></label>
          <label>Wanted lead time<input name="lead_time" maxlength="60" placeholder="e.g. 4` +
      ` weeks"></label>
        </div>
        <label>Message<textarea name="message" rows="2" maxlength="300" placeholder="Volume` +
      ` commitment, payment terms…"></textarea></label>
        <button class="btn btn-primary" style="margin-top:10px">Send counter-offer</button>
      </form>
      <div class="form-msg" id="decideMsg"></div>
    </div>`;
  } else if (o.status === "Negotiating") {
    const c = (o.counters || []).at(-1) || {};
    action =
      `<p class="info-note">↔ Your counter-offer` +
      ` (${money(c.price || 0, q.currency)}/unit${c.leadTime ? ", " + esc(c.leadTime) : ""}) is` +
      ` with the plant. A revised quote will appear here.</p>`;
  } else if (o.status === "Awaiting approval") {
    const a = o.approval || {};
    action =
      role === "buyer"
        ? `<p class="info-note">⏳ Waiting for your company's approver – value` +
          ` ${money((a.value || goods).toFixed(2), q.currency)} is above your limit.</p>`
        : `<div class="decide no-print"><p class="info-note">${esc(
            a.requestedBy || "A" + " buyer"
          )} wants to accept this quote (${money((a.value || goods).toFixed(2), q.currency)}).` +
          ` It is above your company's approval limit.</p>
          <div class="decide-btns"><button class="btn btn-primary" id="approveBtn">Approve` +
          `</button><button class="btn btn-ghost" id="rejectApprBtn">Reject</button></div>
          <div class="form-msg" id="decideMsg"></div></div>`;
  }
  return (
    `<div class="quote-box">
    <h4>Quote${q.version > 1 ? ` <span class="ver">v${q.version}</span>` : ""}${
      expired ? " " + '<span class="status st-rejected">Expired</span>' : ""
    }</h4>
    <div class="quote-grid">
      <div><span>Unit price</span><b>${money(q.price, q.currency)}</b></div>
      <div><span>Goods value</span><b>${money(goods.toFixed(2), q.currency)}</b></div>
      <div><span>Incoterm</span><b>${esc(q.incoterm || "—")}</b></div>
      <div><span>Lead time</span><b>${esc(q.leadTime || "—")}</b></div>
      <div><span>Valid until</span><b>${fmtDate(q.validUntil)}</b></div>
    </div>
    ${
      old.length
        ? `<details class="versions"><summary>Earlier versions (${old.length})</summary><ul>${old
            .map(
              (v) =>
                `<li>v${esc(v.version || "1")}: ${money(v.price, v.currency)}/unit ·` +
                ` ${esc(v.leadTime || "")} · valid to ${fmtDate(v.validUntil)}</li>`
            )
            .join("")}</ul></details>`
        : ""
    }
    ${
      (o.counters || []).length
        ? `<details class="versions"><summary>Your counter-offers (${o.counters.length})` +
          `</summary><ul>${o.counters
            .map(
              (c) =>
                `<li>${money(c.price, q.currency)}/unit${
                  c.leadTime ? " ·" + " " + esc(c.leadTime) : ""
                }${c.message ? " – “" + esc(c.message) + "”" : ""} ` +
                `<time>${fmtTime(c.at)}</time></li>`
            )
            .join("")}</ul></details>`
        : ""
    }
    <details class="landed no-print"${o.status === "Quoted" ? " open" : ""}>
      <summary>Landed-cost calculator</summary>
      <div class="landed-grid">
        <label>Freight (${esc(q.currency)})<input type="number" min="0" step="0.01"` +
    ` id="lcFreight" value="0"></label>
        <label>Insurance %<input type="number" min="0" step="0.1" id="lcIns" value="0.5"></label>
        <label>Import duty %<input type="number" min="0" step="0.1" id="lcDuty" value="10"></label>
        <label>Other charges (${esc(q.currency)})<input type="number" min="0" step="0.01"` +
    ` id="lcOther" value="0"></label>
      </div>
      <p class="landed-out" id="lcOut" data-goods="${goods}" data-qty="${o.qty}"` +
    ` data-cur="${esc(q.currency)}"></p>
    </details>
    ${action}
  </div>`
  );
}

function poHTML(o) {
  if (o.po) {
    const p = o.po;
    return (
      `<div class="sub-card"><h4>Purchase order</h4>
      <dl class="rfq-meta"><dt>PO number</dt><dd>${esc(p.number)}</dd><dt>Value</dt>` +
      `<dd>${money(Number(p.value || 0).toFixed(2), p.currency)}</dd>
      <dt>Payment terms</dt><dd>${esc(p.terms)}</dd><dt>Deliver to</dt><dd>${esc(p.address)}</dd>
      ${p.billing ? `<dt>Bill to</dt><dd>${esc(p.billing)}</dd>` : ""}<dt>Raised</dt>` +
      `<dd>${fmtTime(p.at)}${p.by ? " by " + esc(p.by) : ""}</dd></dl></div>`
    );
  }
  if (o.status !== "Accepted") return "";
  return (
    `<form class="sub-card no-print" id="poForm"><h4>Create purchase order</h4>
    <p class="sub">Turn the accepted quote into a PO –` +
    ` ${money((o.quote.price * o.qty).toFixed(2), o.quote.currency)} for` +
    ` ${Number(o.qty).toLocaleString()} units.</p>
    <div class="two">
      <label>Your PO number<input name="number" required maxlength="40" placeholder="e.g.` +
    ` PO-2026-0142"></label>
      <label>Payment terms<select name="terms" required><option value="">Choose…</option>
        <option>Advance payment</option><option>LC at sight</option><option>Net 30</option>` +
    `<option>Net 60</option></select></label>
    </div>
    <label>Payment schedule<select name="plan">
      <option value="standard">As per payment terms</option>
      <option value="30-40-30">Milestones: 30% advance · 40% after QC release · 30% on delivery` +
    `</option></select></label>
    <label>Delivery address<textarea name="address" rows="2" required minlength="10"` +
    ` maxlength="300"></textarea></label>
    <label>Billing address (if different)<textarea name="billing" rows="2" maxlength="300">` +
    `</textarea></label>
    <button class="btn btn-primary" style="margin-top:12px">Send purchase order</button>
    <div class="form-msg" id="poMsg"></div></form>`
  );
}

function productionHTML(o) {
  const b = o.batches || [];
  if (!b.length && !PRODUCTION.includes(o.status)) return "";
  return `<div class="sub-card"><h4>Production</h4>
    <div class="steps mini">${PRODUCTION.map((s, i) => {
      const at = PRODUCTION.indexOf(o.status),
        passed = ["Dispatched", "Delivered"].includes(o.status);
      return `<div class="${passed || i <= at ? "done" : ""}">${s}</div>`;
    }).join("")}</div>
    ${
      b.length
        ? `<table class="mini-table"><thead><tr><th>Batch</th><th>Stage</th><th>Quantity</th>` +
          `<th>CoA</th></tr></thead><tbody>${b
            .map(
              (x) =>
                `<tr><td>${esc(x.no)}</td><td>${esc(x.stage)}</td>` +
                `<td>${Number(x.qty || 0).toLocaleString()}</td>
       <td>${
         safeUrl(x.coa)
           ? `<a href="${esc(x.coa)}" target="_blank" rel="noopener">Download` + `</a>`
           : x.coa
             ? "Sample CoA (demo)"
             : "Pending"
       }</td></tr>`
            )
            .join("")}</tbody></table>`
        : '<p class="sub">Batch records and Certificates of Analysis will appear here.</p>'
    }</div>`;
}
