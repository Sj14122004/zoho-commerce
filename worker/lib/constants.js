export const MARKETS = [
  "India",
  "Africa",
  "South-East Asia",
  "Latin America",
  "Middle East",
  "CIS",
  "Other"
];
export const DOCS = [
  "COA",
  "GMP certificate",
  "CTD dossier",
  "Stability data",
  "Product specification"
];

export const FLOWS = {
  rfq: [
    "Under review",
    "Quoted",
    "Tech transfer",
    "Exhibit batch",
    "Commercial batch",
    "QC release",
    "Dispatched",
    "Delivered",
    "Closed",
    "Rejected"
  ],
  sample: ["Approved", "Dispatched", "Delivered", "Rejected"],
  audit: ["Scheduled", "Completed", "Rejected"],
  sourcing: ["Searching", "Match found", "No match"],
  complaint: ["Investigating", "CAPA in progress", "Closed", "Rejected"],
  forecast: ["Confirmed", "Partially confirmed", "Declined"]
};
export const PRODUCTION = [
  "Tech transfer",
  "Exhibit batch",
  "Commercial batch",
  "QC release",
  "Dispatched",
  "Delivered"
];
export const ID_PREFIX = {
  rfq: "RFQ",
  sample: "SMP",
  audit: "AUD",
  sourcing: "SRC",
  complaint: "CMP",
  forecast: "FCT"
};
export const PAY_TERMS = ["Advance payment", "LC at sight", "Net 30", "Net 60"];
