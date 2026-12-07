function vaultHTML(o) {
  const docs = o.vault || [];
  if (!docs.length)
    return o.ndaAcceptedAt
      ? '<div class="sub-card"><h4>Document vault</h4><p class="sub">NDA signed – the admin' +
          " will release plant documents here.</p></div>"
      : "";
  const now = Date.now();
  return (
    `<div class="sub-card"><h4>🔒 Document vault <span class="sub"` +
    ` style="font-weight:400">· shared under NDA</span></h4>
    <ul class="vault">${docs
      .map((d) => {
        const exp = d.expiry ? new Date(d.expiry + "T23:59:59").getTime() : 0;
        const state = !exp
          ? ""
          : exp < now
            ? '<span class="status st-rejected">Expired</span>'
            : exp - now < 60 * 864e5
              ? '<span class="status st-negotiating">Expires soon</span>'
              : '<span class="status st-accepted">Valid</span>';
        return (
          `<li><span class="doc-ic">📄</span><div>` +
          `<b>${esc(d.name)}</b>${
            d.expiry ? `<small>Valid until` + ` ${fmtDate(d.expiry)}</small>` : ""
          }</div>
        ${state}${
          safeUrl(d.url)
            ? `<a class="btn btn-ghost" href="${esc(d.url)}"` +
              ` target="_blank" rel="noopener">Open</a>`
            : '<span class="sub">demo file</span>'
        }</li>`
        );
      })
      .join("")}</ul></div>`
  );
}

function paymentsHTML(o) {
  const ms = (o.po && o.po.milestones) || [];
  if (!ms.length) return "";
  const paid = ms.filter((m) => m.status === "paid").reduce((a, m) => a + m.amount, 0);
  const state = (m) =>
    m.status === "paid"
      ? '<span class="status st-accepted">Paid</span>'
      : m.status === "invoiced"
        ? '<span class="status st-negotiating">Invoiced – please pay</span>'
        : Auth.milestoneDue(o, m)
          ? '<span class="status st-under-review">Due now</span>'
          : '<span class="status st-submitted">Upcoming</span>';
  return (
    `<div class="sub-card"><h4>Payment schedule <span class="sub" style="font-weight:400">` +
    `· ${money(paid.toFixed(2), o.po.currency)} of` +
    ` ${money(Number(o.po.value).toFixed(2), o.po.currency)} paid</span></h4>
    <div class="pay-bar"><span style="width:${((paid / (o.po.value || 1)) * 100).toFixed(1)}%">` +
    `</span></div>
    <table class="mini-table"><thead><tr><th>Milestone</th><th>Share</th><th>Amount</th><th>` +
    `Falls due at</th><th>Status</th><th></th></tr></thead><tbody>${ms
      .map(
        (m) =>
          `<tr><td>${esc(m.label)}</td><td>${m.pct}%</td>` +
          `<td>${money(m.amount.toFixed(2), o.po.currency)}</td>` +
          `<td>${esc(m.trigger)}</td><td>${state(m)}</td>
       <td>${
         safeUrl(m.invoiceUrl)
           ? `<a href="${esc(m.invoiceUrl)}" target="_blank"` + ` rel="noopener">Invoice</a>`
           : m.invoiceUrl
             ? "Invoice (demo)"
             : ""
       }</td></tr>`
      )
      .join("")}</tbody></table></div>`
  );
}

function artworkHTML(o) {
  const list = o.artwork || [],
    open = Auth.ARTWORK_OPEN.includes(o.status);
  if (!list.length && !open) return "";
  const st = o.artworkStatus || "Not started";
  const row = (a) => {
    const what = {
      artwork: `Your artwork v${a.version}`,
      proof: `Print proof v${a.version}`,
      approval: "Proof approved",
      changes: "Changes requested"
    }[a.type];
    return (
      `<li class="aw-${a.type}"><div><b>${what}</b> <small>${esc(a.by || "")} ·` +
      ` ${fmtTime(a.at)}</small>${a.note ? `<div>${esc(a.note)}</div>` : ""}</div>
      ${
        safeUrl(a.url)
          ? `<a class="btn btn-ghost" href="${esc(a.url)}" target="_blank"` +
            ` rel="noopener">Open</a>`
          : a.url
            ? '<span class="sub">demo file</span>'
            : ""
      }</li>`
    );
  };
  const canSubmit =
    open && ["Not started", "Changes requested", "Approved"].includes(st) && st !== "Approved";
  return (
    `<div class="sub-card"><h4>🎨 Packaging artwork <span class="status` +
    ` st-${slug(st)}">${esc(st)}</span></h4>
    ${
      list.length
        ? `<ul class="artwork">${list.map(row).join("")}</ul>`
        : '<p class="sub">' +
          "Share your carton, label and leaflet artwork. The plant sends back a print proof for" +
          " you to approve before printing.</p>"
    }
    ${
      st === "Proof sent"
        ? `<div class="decide no-print"><label>Comments (needed if you ask for changes)` +
          `<textarea id="awNote" rows="2" maxlength="500"></textarea></label>
        <div class="decide-btns"><button class="btn btn-primary" id="awApprove">Approve proof` +
          `</button><button class="btn btn-ghost" id="awChanges">Request changes</button></div>
        <div class="form-msg" id="awMsg"></div></div>`
        : ""
    }
    ${
      canSubmit
        ? `<form class="no-print" id="awForm"><div class="two">
        <label>Artwork link (https://…)<input name="url" type="url" required` +
          ` placeholder="Google Drive / WorkDrive / Dropbox link"></label>
        <label>Note<input name="note" maxlength="300" placeholder="Pack size, languages…">` +
          `</label></div>
        <button class="btn btn-ghost"` +
          ` style="margin-top:10px">${
            list.some((a) => a.type === "artwork") ? "Send" + " revised artwork" : "Send artwork"
          }</button>
        <div class="form-msg" id="awMsg"></div></form>`
        : ""
    }
  </div>`
  );
}

function threadHTML(o) {
  const t = o.thread || [];
  return (
    `<div class="sub-card no-print"><h4>💬 Messages with JollyRx</h4>
    ${
      t.length
        ? `<ul class="thread">${t
            .map(
              (m) =>
                `<li class="from-${m.from}"><div` +
                ` class="bubble">${esc(m.text)}</div><small>${esc(
                  m.from === "admin" ? "JollyRx" + " team" : m.name
                )} · ${fmtTime(m.at)}</small></li>`
            )
            .join("")}</ul>`
        : '<p class="sub">Questions about this request? Ask here – the team replies on this' +
          " page and by email.</p>"
    }
    <form id="threadForm" class="thread-form"><textarea name="text" rows="2" maxlength="1000"` +
    ` required placeholder="Write a message…"></textarea>
      <button class="btn btn-primary">Send</button></form><div class="form-msg" id="threadMsg">` +
    `</div></div>`
  );
}

function detailsHTML(o) {
  const d = o.details;
  if (!d) return "";
  const LABEL = {
    qty: "Quantity",
    purpose: "Purpose",
    address: "Delivery address",
    type: "Audit type",
    preferredDate: "Preferred date",
    org: "Auditing organisation",
    notes: "Notes",
    molecule: "Molecule",
    strength: "Strength",
    form: "Dosage form",
    volume: "Annual volume",
    market: "Target market",
    rfq_id: "Related order",
    batch_no: "Batch",
    category: "Problem",
    severity: "Severity",
    description: "Description",
    months: "Forecast"
  };
  const monthName = (m) =>
    new Date(m + "-01T12:00:00").toLocaleDateString(undefined, {
      month: "short",
      year: "2-digit"
    });
  const months = (v) =>
    v
      .map((m) => `${esc(monthName(m.month))}: <b>${Number(m.qty).toLocaleString()}</b>`)
      .join(" · ");
  const value = (k, v) =>
    k === "preferredDate" ? fmtDate(v) : typeof v === "number" ? v.toLocaleString() : v;
  return Object.entries(d)
    .filter(([, v]) => v !== "" && v != null)
    .map(
      ([k, v]) =>
        `<dt>${esc(LABEL[k] || k)}</dt>` +
        `<dd>${Array.isArray(v) ? months(v) : esc(value(k, v))}</dd>`
    )
    .join("");
}

function demoCanAdvance(o) {
  if (!DEMO) return false;
  if (((o.thread || []).slice(-1)[0] || {}).from === "buyer") return true;
  if (["Artwork received", "Changes requested"].includes(o.artworkStatus)) return true;
  if (o.po && (o.po.milestones || []).some((m) => m.status !== "paid" && Auth.milestoneDue(o, m)))
    return true;
  if (STOPPED.includes(o.status) || DONE.includes(o.status) || OPEN_FOR_BUYER.includes(o.status))
    return false;
  if (kindOf(o) === "rfq" && o.status === "Accepted") return !(o.vault || []).length;
  return true;
}
