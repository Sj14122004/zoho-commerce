const REQ_TYPES = {
  sample: {
    title: "Request a sample",
    sub: (n) => `Small quantity of ${n} for lab testing before you place an RFQ.`,
    fields: (n) => {
      const f = findNode(n);
      return (
        `<label>Sample quantity (${f.unit}, max 1,000)<input type="number" name="qty"` +
        ` min="1" max="1000" value="${Math.min(200, f.moqQty)}" required></label>
        <label>Purpose<select name="purpose" required><option value="">Choose…</option>
          <option>Analytical testing</option><option>Stability study</option><option>` +
        `Bioequivalence</option><option>Regulatory filing</option></select></label>
        <label>Delivery address<textarea name="address" rows="3" required minlength="10">` +
        `</textarea></label>`
      );
    }
  },
  audit: {
    title: "Request a supplier audit",
    sub: (n) =>
      `Ask to audit the plant behind ${n}. Its identity is shared only with your auditor, under` +
      ` NDA.`,
    fields: () =>
      `<label>Audit type<select name="type" required><option value="">Choose…</option>
          <option>On-site</option><option>Remote</option><option>Questionnaire</option>` +
      `</select></label>
        <label>Preferred date<input type="date" name="preferredDate"` +
      ` min="${new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10)}"></label>
        <label>Auditing organisation<input name="org" maxlength="100" placeholder="Your QA team` +
      ` or third-party auditor"></label>
        <label>Scope / notes<textarea name="notes" rows="2" maxlength="300"></textarea></label>`
  },
  sourcing: {
    title: "Post a sourcing request",
    sub: () =>
      "Can't find it in the catalogue? Tell us what you need and we'll look across our partner" +
      " plants.",
    fields: () =>
      `<label>Molecule<input name="molecule" required minlength="2" maxlength="100"` +
      ` placeholder="e.g. Azithromycin"></label>
        <div class="two">
          <label>Strength<input name="strength" maxlength="60" placeholder="e.g. 500 mg"></label>
          <label>Dosage form<select name="form"><option value="">Any</option><option>Tablet` +
      `</option><option>Capsule</option><option>Oral Suspension</option><option>Injection` +
      `</option><option>Syrup</option><option>Other</option></select></label>
        </div>
        <div class="two">
          <label>Annual volume<input name="volume" maxlength="60" placeholder="e.g. 5 M` +
      ` tablets"></label>
          <label>Target market<select name="market"><option value="">Any` +
      `</option>${TARGET_MARKETS.map((m) => `<option>${m}</option>`).join("")}</select>` +
      `</label>
        </div>
        <label>Notes (registration, packaging…)<textarea name="notes" rows="2" maxlength="300">` +
      `</textarea></label>`
  },
  complaint: {
    title: "Report a quality issue",
    sub: (n) =>
      `Raise a complaint on ${n}. Our QA team investigates with the plant and shares the root` +
      ` cause and CAPA here.`,
    fields: (n, ctx = {}) =>
      `<input type="hidden" name="rfq_id" value="${escHTML(ctx.rfq_id || "")}">
        <div class="two">
          <label>Batch number${
            (ctx.batches || []).length
              ? `<select name="batch_no"><option value="">Not sure</option>` +
                ctx.batches.map((b) => `<option>${escHTML(b)}</option>`).join("") +
                `</select>`
              : `<input name="batch_no" maxlength="40" placeholder="From the pack / CoA">`
          }</label>
          <label>Severity<select name="severity" required><option value="">Choose…</option>
            <option value="Critical">Critical – patient safety risk</option><option` +
      ` value="Major">Major – affects use or release</option><option value="Minor">Minor –` +
      ` cosmetic / paperwork</option></select></label>
        </div>
        <label>What went wrong?<select name="category" required><option value="">Choose…</option>
          <option>Quality defect</option><option>Packaging / labelling</option><option>` +
      `Documentation</option><option>Quantity mismatch</option><option>Damaged in transit` +
      `</option><option>Other</option></select></label>
        <label>Description<textarea name="description" rows="3" required minlength="10"` +
      ` maxlength="1000" placeholder="What you found, how many units, photos link…"></textarea>` +
      `</label>`
  },
  forecast: {
    title: "Share a demand forecast",
    sub: (n) =>
      `Tell us what you expect to order of ${n} over the next 6 months. The plant confirms the` +
      ` capacity it can reserve for you – no commitment until you send an RFQ.`,
    fields: (n) => {
      const f = findNode(n),
        now = new Date();
      const months = Array.from(
        { length: 6 },
        (_, i) => new Date(now.getFullYear(), now.getMonth() + 1 + i, 1)
      );
      return (
        `<div class="forecast-grid">${months
          .map((d) => {
            const key = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
            const label = d.toLocaleDateString(undefined, { month: "short", year: "numeric" });
            return (
              `<label>${label}<input type="number" min="0" step="1"` +
              ` data-month="${key}" placeholder="0"></label>`
            );
          })
          .join("")}</div>
        <p class="sub" style="margin:6px 0 0">Quantities in ${f.unit}. MOQ per order: ${f.moq}.</p>
        <label>Notes<textarea name="notes" rows="2" maxlength="300" placeholder="Tenders,` +
        ` launches, seasonality…"></textarea></label>`
      );
    }
  }
};

const reqOverlay = document.getElementById("reqOverlay");
const reqForm = document.getElementById("reqForm");
const reqMsg = document.getElementById("reqMsg");
let reqKind = "",
  reqNode = "";

function openRequest(kind, node = "", ctx = {}) {
  if (!Auth.session()) {
    location.href = "login.html?next=catalog.html";
    return;
  }
  reqKind = kind;
  reqNode = node;
  const t = REQ_TYPES[kind];
  document.getElementById("reqTitle").textContent = t.title;
  document.getElementById("reqSub").textContent = t.sub(node);
  document.getElementById("reqFields").innerHTML = t.fields(node, ctx);
  reqMsg.textContent = "";
  reqOverlay.classList.add("open");
}
document.getElementById("reqCancel").onclick = () => reqOverlay.classList.remove("open");
reqOverlay.addEventListener("click", (e) => {
  if (e.target === reqOverlay) reqOverlay.classList.remove("open");
});

reqForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const details = {};
  [...reqForm.elements].forEach((el) => {
    if (el.name) details[el.name] = el.type === "number" ? Number(el.value) : el.value.trim();
  });
  const monthInputs = reqForm.querySelectorAll("[data-month]");
  if (monthInputs.length)
    details.months = [...monthInputs].map((i) => ({
      month: i.dataset.month,
      qty: Math.max(0, Math.round(Number(i.value) || 0))
    }));
  reqMsg.style.color = "#5f7586";
  reqMsg.textContent = "Sending…";
  try {
    const res = await Auth.createRequest(reqKind, reqNode, details);
    reqMsg.style.color = "#1c7c82";
    reqMsg.textContent = `${res.id} sent. Follow it under Orders.`;
    setTimeout(() => reqOverlay.classList.remove("open"), 2000);
  } catch (err) {
    reqMsg.style.color = "#b3261e";
    reqMsg.textContent = err.message;
    if (!Auth.session()) setTimeout(() => (location.href = "login.html"), 1200);
  }
});
