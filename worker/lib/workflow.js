export const COMPLAINT_CATEGORIES = [
  "Quality defect",
  "Packaging / labelling",
  "Documentation",
  "Quantity mismatch",
  "Damaged in transit",
  "Other"
];
export const SEVERITIES = ["Critical", "Major", "Minor"];
export const ARTWORK_OPEN = [
  "Accepted",
  "PO issued",
  "Tech transfer",
  "Exhibit batch",
  "Commercial batch"
];
export const ORDER_STAGES = [
  "PO issued",
  "Tech transfer",
  "Exhibit batch",
  "Commercial batch",
  "QC release",
  "Dispatched",
  "Delivered"
];

export function milestonePlan(plan, terms, value) {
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
export const milestoneDue = (o, m) =>
  ORDER_STAGES.indexOf(o.status) >= ORDER_STAGES.indexOf(m.trigger);
