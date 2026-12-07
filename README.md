# JollyRx – B2B pharma storefront with a masked plant vault

JollyRx is a prototype B2B contract-manufacturing marketplace. Buyers browse formulations by an
anonymous **Node ID** (for example `NODE-BD-01`) and send a **Request for Quote (RFQ)**. Real plant
names, factory addresses and drug licences stay in a private vault and are never sent to the storefront.
All data is fictional.

| Part | Where | Live |
|---|---|---|
| Public storefront | this repo (static site on Render) | https://jollyrx-storefront.onrender.com |
| API (RFQs, buyers, catalog) | `worker/` (Cloudflare Worker: `worker.js` router, `routes/`, `lib/`) | https://jollyrx-api.jollyrx-storefront.workers.dev |
| Plant Vault + admin panel | [jollyhealthcare](https://github.com/Sj14122004/jollyhealthcare) (Supabase + static admin on Render) | https://jollyrx.onrender.com |
| Zoho Creator / Zoho Commerce setup | `zoho/` | see [Zoho setup](#zoho-setup) |

## Architecture

```
 Plant Vault (Zoho Creator / Supabase)          Storefront (Zoho Commerce / Render)
 ┌──────────────────────────────┐   masked     ┌──────────────────────────────┐
 │ CONFIDENTIAL                 │   sync  ───► │ PUBLIC CATALOG               │
 │  Real Plant Name             │              │  Node ID, Molecule,          │
 │  Factory Address             │              │  Dosage Form, Certification, │
 │  License No.                 │              │  MOQ   (no prices, no cart)  │
 │ PUBLIC: Node ID, Molecule,   │              │                              │
 │  Dosage Form, Cert, MOQ      │ ◄── RFQ ──── │ "Request Quote (RFQ)" popup: │
 │ RFQ Inquiries (by Node ID)   │   logged     │  Buyer Name, Email, Qty      │
 └──────────────────────────────┘   via Worker └──────────────────────────────┘
```

- **Masking is enforced by the database, not the UI.** In Supabase the public role has column
  privileges on `node, molecule, form, cert, moq` only. A request for `name`, `address` or
  `license` is refused with `permission denied`. Admins see the real identity only through
  `reveal_plant()`, which writes every reveal to an access log.
- **Sync:** the Worker reads the masked catalog live from the vault (`POST /catalog`) and validates
  every RFQ's Node ID and MOQ against it. On Zoho, a Creator workflow publishes the same masked
  fields to Commerce (`zoho/creator/sync_to_commerce.dg`).
- **RFQ logging:** every RFQ is written into the vault's `rfqs` table mapped to the Node ID
  (`public.log_rfq_from_api()`, guarded by a key only the Worker holds), copied to Zoho Creator
  when `CREATOR_URL` is set, and emailed to the admin.

## How it meets the brief

| Brief | Implementation |
|---|---|
| 3 fictional plants with Real Plant Name, Factory Address, License No. | Vault table `plants` (Supabase) · `zoho/creator/plant_vault_seed.csv` for Creator |
| Mapped to a public Masked Node ID + Molecule, Dosage Form, Certification, MOQ | `NODE-BD-01`, `NODE-GJ-02`, `NODE-HP-03` |
| Storefront shows only Node ID, Dosage Form, Certification, MOQ | `catalog.html` + `js/data.js`; Worker `/catalog` returns masked columns only |
| Hide retail pricing and "Add to Cart" | No prices or cart on this storefront · `zoho/commerce/custom-code.html` hides them on Zoho Commerce |
| "Request Quote (RFQ)" popup with account Email, Password, Target Quantity (approved buyers only) | `js/quick-rfq.js` (Zoho Commerce storefront) · full RFQ form for logged-in buyers |
| Inquiry logged back to the vault mapped to the Node ID | Worker `/rfq/quick` and `/rfq` → `log_rfq_from_api()` (and Zoho Creator `log_rfq` Custom API) |

Beyond the brief: buyer accounts with admin approval (with phone number for follow-up), quotes,
order tracking, a document vault, messages, an AI assistant, and an admin panel with an RFQ
pipeline and an audited "reveal plant identity" action.

## Zoho setup

The prototype runs end to end on Supabase + Cloudflare + Render. To run it on Zoho:

1. **Zoho Creator – Plant Vault**
   - Create an app **JollyRx Vault** with a form **Plant_Vault**: `Masked_Node_ID` (single line, unique),
     `Real_Plant_Name`, `Factory_Address` (multi line), `License_No`, `Molecule`, `Dosage_Form`
     (dropdown: Tablets, Capsules, Injectables, Syrup), `Certification` (dropdown: WHO-GMP, Schedule M),
     `MOQ` (number), `Commerce_Product_ID` (single line, hidden).
   - Import `zoho/creator/plant_vault_seed.csv` into it.
   - Create a form **RFQ_Inquiries**: `RFQ_Ref`, `Masked_Node_ID` (lookup → Plant_Vault, shows Masked_Node_ID),
     `Buyer_Name`, `Email`, `Phone`, `Company`, `Target_Quantity` (number), `Below_MOQ` (checkbox),
     `Notes` (multi line), `Status` (dropdown: New, Contacted, Quoted, Closed).
   - Restrict the confidential fields to the admin role (Creator > Settings > Users and permissions).
2. **Creator → Worker (RFQ logging):** add the Custom API in `zoho/creator/log_rfq_custom_api.dg`
   (Creator > Microservices > Custom API > Create; method POST, authentication Public Key,
   response type Standard). Put its URL in `.env` as `CREATOR_URL` and run `npm run worker:deploy`.
   The Worker posts each RFQ as JSON (`rfq_id`, `buyer_name`, `email`, `phone`, `company`,
   `target_qty`, `masked_node_id`, `below_moq`, `notes`); it is stored against the Plant_Vault
   record with that Node ID, never the real plant name.
3. **Creator → Commerce (masked sync):** add the workflow in `zoho/creator/sync_to_commerce.dg`
   (Creator > Workflow > Form workflow > Plant_Vault > "Successful form submission", Created or
   Edited). It needs a Connection named `zoho_commerce` (Zoho OAuth > Zoho Commerce, scope
   `ZohoCommerce.items.ALL`). Replace `YOUR_COMMERCE_ORG_ID` with your organization ID
   (Commerce > Settings > Organization), and set `apiBase` to `commerce.zoho.in` (India DC) or
   `commerce.zoho.com` (US DC) to match your account.
   Saving each vault record publishes `NODE-XX-NN – Molecule` with only the masked specs; the
   real plant name, factory address and licence number are never sent.
4. **Zoho Commerce – storefront:** paste `zoho/commerce/custom-code.html` into the site's footer code.
   It hides prices and cart buttons and adds the RFQ popup to every product named with a Node ID.
   Add the store's URL to `ALLOWED_ORIGIN` in `.env` and run `npm run worker:deploy`.

## Run locally

```bash
cp .env.example .env          # fill in the values
npm start                     # builds js/config.js and serves http://localhost:3000
npm run worker:dev            # optional: API on http://localhost:8787 (set API_BASE to it)
```

With `API_BASE` empty the storefront runs in demo mode (data kept in the browser only).

## Deploy

- **Worker:** `npm run worker:deploy` uploads the server keys from `.env` as Cloudflare secrets and deploys.
  First time only: `npx wrangler login`, then `npx wrangler kv namespace create USERS` and put the id in `wrangler.toml`.
- **Storefront:** Render static site, build command `npm run build`, env `API_BASE` = the Worker URL.

## Configuration (`.env`)

| Key | Purpose |
|---|---|
| `API_BASE` | Worker URL used by the storefront (public) |
| `JWT_SECRET` | Signs buyer logins and CAPTCHAs |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Read the masked catalog, log RFQs, check admin logins |
| `VAULT_RFQ_KEY` | Key for `log_rfq_from_api()`; its SHA-256 is stored in Supabase `private.api_keys` |
| `CREATOR_URL` | Optional Zoho Creator Custom API URL; RFQs are copied there |
| `RESEND_API_KEY`, `FROM_EMAIL`, `ADMIN_EMAIL` | Emails (admin notifications, buyer updates) |
| `ALLOWED_ORIGIN` | Sites allowed to call the API (storefront, admin, Zoho store) |
| `AI_CHAT`, `GEMINI_API_KEY`, `GEMINI_MODEL` | Optional AI assistant |

## How AI was used

- **Learning the platforms:** used an AI assistant to summarise Zoho Creator (forms, lookups, Custom
  APIs, Deluge `invokeurl`, connections) and the Zoho Commerce products API and custom-code options,
  then checked the answers against Zoho's documentation.
- **Writing code:** generated and reviewed the Worker, the RFQ popup, the Deluge scripts and the SQL,
  with the AI (Claude Code) working directly in the repository.
- **Testing:** the AI drove a headless browser to check each change (login, RFQ popup, the Zoho
  snippet on a mock product page) and called the live API to confirm masking and RFQ logging.
- **Security review:** used it to check that confidential columns are blocked at the database level,
  that RFQ logging needs a server-held key, and that the CAPTCHA can't be reused.

## Demo video outline (3 minutes)

1. **0:00 Vault** – admin panel Plants page: confidential fields hidden; "Reveal" is logged.
2. **0:40 Masking** – call `/catalog`: only Node ID, molecule, form, certification, MOQ come back.
3. **1:10 Storefront** – catalog with no prices or cart; click "Request Quote (RFQ)", submit Name, Email, Qty.
4. **1:50 Logged back** – the RFQ appears in the admin RFQ Inquiries under its Node ID; admin email arrives.
5. **2:20 Code** – `js/quick-rfq.js`, `worker/routes/rfq.js` (`quickRfq`), `worker/lib/vault.js`
   (`logRfq`), `zoho/creator/*.dg`, `zoho/commerce/custom-code.html`.
