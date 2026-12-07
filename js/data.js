/* Public, masked data only. Real plant names, addresses and licence numbers stay in the Plant Vault (Zoho Creator / Supabase).
   Region is kept broad on purpose so it cannot identify a plant. */
const FORMULATIONS = [
  // Node ID, molecule, form, certification and MOQ mirror the Plant Vault (Worker POST /catalog).
  {
    node: "NODE-BD-01", molecule: "Paracetamol 500 mg", form: "Tablets", cert: "WHO-GMP",
    moq: "100,000 tablets", moqQty: 100000, unit: "tablets",
    pharmacopeia: "IP / BP / USP", dossier: "CTD available", markets: ["India", "Africa", "South-East Asia", "Latin America"],
    capacity: "150 M tablets / year", leadTime: "5–7 weeks", region: "North India",
    packaging: "Alu-PVC blister 10×10, HDPE bottle", responseTime: "~24 h", lastAudit: "2026-08-14",
    quality: { inspections: "WHO PQ (2025), CDSCO (2026)", warningLetters: "None in 5 years", recalls: "None in 5 years",
               importAlerts: "None", customerAudits: "Allowed (on-site & remote)", qms: "Electronic QMS – deviations & CAPA tracked",
               changeControl: "90 days advance notice to buyers", gmpExpiry: "2027-09-30" }
  },
  {
    node: "NODE-GJ-02", molecule: "Ceftriaxone 1 g", form: "Injectables", cert: "Schedule M",
    moq: "25,000 vials", moqQty: 25000, unit: "vials",
    pharmacopeia: "IP / BP", dossier: "CTD in preparation", markets: ["India", "Africa"],
    capacity: "8 M vials / year", leadTime: "6–8 weeks", region: "West India",
    packaging: "Dry powder vial with WFI ampoule, carton of 1", responseTime: "~48 h", lastAudit: "2026-03-02",
    quality: { inspections: "CDSCO (2025)", warningLetters: "None in 5 years", recalls: "1 voluntary recall (2022, labelling) – closed",
               importAlerts: "None", customerAudits: "Allowed (on-site)", qms: "Paper-based QMS, digitising 2027",
               changeControl: "60 days advance notice to buyers", gmpExpiry: "2027-01-15" }
  },
  {
    node: "NODE-HP-03", molecule: "Metformin 850 mg", form: "Tablets", cert: "WHO-GMP",
    moq: "200,000 tablets", moqQty: 200000, unit: "tablets",
    pharmacopeia: "IP / BP / USP", dossier: "CTD available", markets: ["India", "Africa", "Middle East", "CIS"],
    capacity: "200 M tablets / year", leadTime: "6–8 weeks", region: "North India",
    packaging: "Alu-Alu blister 10×10, HDPE bottle", responseTime: "~24 h", lastAudit: "2026-06-20",
    quality: { inspections: "WHO PQ (2024), CDSCO (2025), NAFDAC (2025)", warningLetters: "None in 5 years", recalls: "None in 5 years",
               importAlerts: "None", customerAudits: "Allowed (on-site, remote & questionnaire)", qms: "Electronic QMS – deviations & CAPA tracked",
               changeControl: "90 days advance notice to buyers", gmpExpiry: "2028-02-28" }
  }
];

const TARGET_MARKETS = ["India", "Africa", "South-East Asia", "Latin America", "Middle East", "CIS", "Other"];
const DOC_TYPES = ["COA", "GMP certificate", "CTD dossier", "Stability data", "Product specification"];
const findNode = id => FORMULATIONS.find(f => f.node === id);

/* Market eligibility: which certification a target country typically asks for (simplified, for guidance only) */
const COUNTRY_RULES = {
  "India":        { market: "India",           needs: ["Schedule M", "WHO-GMP"], note: "Revised Schedule M or WHO-GMP" },
  "Nigeria":      { market: "Africa",          needs: ["WHO-GMP"], note: "NAFDAC registration usually expects WHO-GMP" },
  "Kenya":        { market: "Africa",          needs: ["WHO-GMP"], note: "PPB tenders usually expect WHO-GMP" },
  "Ghana":        { market: "Africa",          needs: ["WHO-GMP"], note: "FDA Ghana usually expects WHO-GMP" },
  "Tanzania":     { market: "Africa",          needs: ["WHO-GMP"], note: "TMDA usually expects WHO-GMP" },
  "Philippines":  { market: "South-East Asia", needs: ["WHO-GMP"], note: "FDA Philippines usually expects WHO-GMP" },
  "Vietnam":      { market: "South-East Asia", needs: ["WHO-GMP"], note: "DAV usually expects WHO-GMP" },
  "Myanmar":      { market: "South-East Asia", needs: ["WHO-GMP"], note: "WHO-GMP expected" },
  "Peru":         { market: "Latin America",   needs: ["WHO-GMP"], note: "DIGEMID usually expects WHO-GMP" },
  "Bolivia":      { market: "Latin America",   needs: ["WHO-GMP"], note: "WHO-GMP expected" },
  "UAE":          { market: "Middle East",     needs: ["WHO-GMP"], note: "MOHAP usually expects WHO-GMP" },
  "Iraq":         { market: "Middle East",     needs: ["WHO-GMP"], note: "WHO-GMP expected" },
  "Uzbekistan":   { market: "CIS",             needs: ["WHO-GMP"], note: "WHO-GMP expected" },
  "Kazakhstan":   { market: "CIS",             needs: ["WHO-GMP"], note: "WHO-GMP expected" }
};
// eligible when the node serves the market AND holds an accepted certification
function eligibility(f, country) {
  const r = COUNTRY_RULES[country];
  if (!r) return null;
  if (!f.markets.includes(r.market)) return { ok: false, why: `Not registered for ${r.market}` };
  if (!r.needs.includes(f.cert)) return { ok: false, why: `Needs ${r.needs.join(" or ")}` };
  return { ok: true, why: r.note };
}
const fmtAudit = iso => new Date(iso).toLocaleDateString(undefined, { month: "short", year: "numeric" });

/* Compact card: only the main facts. mode "shop" adds the actions (products page). */
function nodeCardHTML(f, mode) {
  const shop = mode === "shop" || mode === true;
  return `
    <div class="card-top">
      <div class="node">${f.node}</div>
      ${shop ? `<label class="compare-tick" title="Compare"><input type="checkbox" class="cmp" data-node="${f.node}"> Compare</label>` : ""}
    </div>
    <div class="badges">
      <span class="badge">${f.cert}</span>
      <span class="badge badge-verified" title="Audited by JollyRx – ${fmtAudit(f.lastAudit)}">✔ Verified</span>
    </div>
    <dl>
      <dt>Molecule</dt><dd>${f.molecule}</dd>
      <dt>Dosage Form</dt><dd>${f.form}</dd>
      <dt>Certification</dt><dd>${f.cert}</dd>
      <dt>MOQ</dt><dd>${f.moq}</dd>
    </dl>
    ${shop ? `<button type="button" class="link-btn details-link" data-node="${f.node}">View full details →</button>
    <div class="card-actions">
      <button class="btn btn-primary rfq" data-node="${f.node}">Request Quote</button>
      <button class="btn btn-ghost add-list" data-node="${f.node}" title="Add to RFQ list">+ RFQ list</button>
    </div>` : ""}`;
}

/* Full details for the popup */
function nodeDetailsHTML(f) {
  const rows = [["Molecule", f.molecule], ["Dosage form", f.form], ["Certification", f.cert], ["MOQ", f.moq],
    ["Pharmacopeia", f.pharmacopeia], ["Dossier", f.dossier], ["Lead time", f.leadTime], ["Capacity", f.capacity],
    ["Region", f.region], ["Markets", f.markets.join(", ")], ["Packaging", f.packaging],
    ["Typical reply", f.responseTime], ["Last audit", fmtAudit(f.lastAudit)]];
  return `<div class="detail-head">
      <div><div class="node">${f.node}</div>
        <div class="badges"><span class="badge">${f.cert}</span><span class="badge badge-verified">✔ Verified · audit ${fmtAudit(f.lastAudit)}</span></div></div>
    </div>
    <dl class="detail-list">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>
    ${f.quality ? `<h4 class="detail-sub">Quality profile</h4>
    <dl class="detail-list">${[["Regulatory inspections", f.quality.inspections], ["Warning letters", f.quality.warningLetters],
      ["Recalls", f.quality.recalls], ["Import alerts", f.quality.importAlerts], ["Customer audits", f.quality.customerAudits],
      ["Deviation / CAPA", f.quality.qms], ["Change control", f.quality.changeControl],
      ["GMP certificate valid until", new Date(f.quality.gmpExpiry).toLocaleDateString(undefined, { month: "short", year: "numeric" })]]
      .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>` : ""}`;
}
