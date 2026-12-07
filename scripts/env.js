// Single source of config: the root .env file (or real environment variables on a host).
//   node scripts/env.js config   -> writes js/config.js with PUBLIC keys only
//   node scripts/env.js secrets  -> uploads SERVER keys to Cloudflare as Worker secrets
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.join(__dirname, "..");
const file = path.join(root, ".env");
const env = {};
if (fs.existsSync(file)) {
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
const get = (k, d = "") => process.env[k] || env[k] || d;

const PUBLIC = ["API_BASE", "AI_CHAT"];
const SERVER = ["JWT_SECRET", "CREATOR_URL", "RESEND_API_KEY",
                "ADMIN_EMAIL", "FROM_EMAIL", "ALLOWED_ORIGIN", "GEMINI_API_KEY", "GEMINI_MODEL",
                "SUPABASE_URL", "SUPABASE_ANON_KEY", "VAULT_RFQ_KEY"];

const cmd = process.argv[2];

if (cmd === "config") {
  const config = {
    API_BASE: get("API_BASE"),
    AI_CHAT: get("AI_CHAT", "false") === "true"
  };
  fs.writeFileSync(path.join(root, "js", "config.js"),
    "// AUTO-GENERATED from .env by scripts/env.js – do not edit.\nconst CONFIG = " + JSON.stringify(config, null, 2) + ";\n");
  console.log("js/config.js built from .env (" + PUBLIC.join(", ") + ")");
} else if (cmd === "secrets") {
  const secrets = {};
  for (const k of SERVER) if (get(k)) secrets[k] = get(k);
  const missing = SERVER.filter(k => !secrets[k] && !k.startsWith("GEMINI_") && k !== "CREATOR_URL");
  if (missing.length) console.warn("Warning: empty in .env -> " + missing.join(", "));
  const r = spawnSync("npx", ["--yes", "wrangler", "secret", "bulk"],
    { cwd: root, input: JSON.stringify(secrets), stdio: ["pipe", "inherit", "inherit"], shell: true });
  process.exit(r.status ?? 1);
} else {
  console.log("Usage: node scripts/env.js config|secrets");
  process.exit(1);
}
