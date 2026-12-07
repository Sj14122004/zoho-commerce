const SESSION_KEY = "jollyrx_session";
const DEMO = !CONFIG.API_BASE;

const Auth = {
  session() {
    try {
      return JSON.parse(localStorage.getItem(SESSION_KEY));
    } catch {
      return null;
    }
  },
  logout() {
    localStorage.removeItem(SESSION_KEY);
  },

  async register(name, email, password, captcha, company, phone) {
    if (DEMO) {
      Auth._demoUser(email, {
        name: name.trim(),
        company: (company || "").trim(),
        createdAt: new Date().toISOString()
      });
      return Auth._demoLogin({ name: name.trim(), email });
    }
    const res = await Auth._post("/register", {
      name,
      email,
      password,
      company,
      phone,
      ...captcha
    });
    return res.pending ? res : Auth._save(res);
  },
  async login(email, password, captcha) {
    if (DEMO) {
      return Auth._demoLogin({
        name: Auth._demoUser(email).name || Auth.nameFromEmail(email),
        email
      });
    }
    return Auth._save(await Auth._post("/login", { email, password, ...captcha }));
  },
  async forgot(email, captcha) {
    if (DEMO) {
      const code = String(Math.floor(Math.random() * 1000000)).padStart(6, "0");
      sessionStorage.setItem("demo_otp", email.toLowerCase() + ":" + code);
      return { ok: true, message: "Demo mode (no email server): your code is " + code };
    }
    return Auth._post("/forgot", { email, ...captcha });
  },
  async resetPassword(email, otp, password, captcha) {
    if (DEMO) {
      if (sessionStorage.getItem("demo_otp") !== email.toLowerCase() + ":" + otp.trim())
        throw new Error("Invalid or expired code. Request a new one.");
      sessionStorage.removeItem("demo_otp");
      return { ok: true, message: "Password updated. You can log in now." };
    }
    return Auth._post("/reset", { email, otp, password, ...captcha });
  },

  async orders() {
    if (DEMO) {
      const me = Auth.session().user.email.toLowerCase();
      return JSON.parse(localStorage.getItem("rfq_log") || "[]")
        .filter((o) => (o.email || "").toLowerCase() === me && o.id)
        .map((o) => ({ kind: "rfq", ...o }));
    }
    return (await Auth._authed("/orders", {})).orders || [];
  },
  async account() {
    if (DEMO) {
      const s = Auth.session(),
        u = Auth._demoUser(s.user.email);
      return {
        name: Auth.displayName(s),
        email: s.user.email,
        company: u.company || "",
        status: "approved",
        createdAt: u.createdAt || null,
        role: Auth.demoRole(),
        approvalLimit: Auth._team().limit || 0
      };
    }
    return (await Auth._authed("/account", {})).account;
  },
  async updateAccount(name, company) {
    if (DEMO) {
      Auth._demoUser(Auth.session().user.email, { name, company });
      const s = Auth.session();
      s.user.name = name;
      Auth._save(s);
      return { message: "Profile saved." };
    }
    const res = await Auth._authed("/account/update", { name, company });
    Auth._save({ token: res.token, user: res.user });
    return res;
  },
  async changePassword(current, password) {
    if (DEMO) return { message: "Demo mode: passwords are not stored, so nothing was changed." };
    return Auth._authed("/account/password", { current, password });
  },
  async contactAdmin(subject, message, rfq_id) {
    if (DEMO) {
      const log = JSON.parse(localStorage.getItem("contact_log") || "[]");
      log.unshift({
        subject,
        message,
        rfq_id,
        email: Auth.session().user.email,
        at: new Date().toISOString()
      });
      localStorage.setItem("contact_log", JSON.stringify(log));
      return { message: "Demo mode: message saved locally (no email server)." };
    }
    return Auth._authed("/contact", { subject, message, rfq_id });
  },

  async chat(message, history, context) {
    return Auth._post("/chat", { message, history, context });
  },

  nameFromEmail(email) {
    return (
      String(email)
        .split("@")[0]
        .replace(/[\d_]+/g, " ")
        .split(/[.\-\s]+/)
        .filter(Boolean)
        .map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase())
        .join(" ") || "Buyer"
    );
  },
  displayName(s = Auth.session()) {
    return s
      ? s.user.name && !s.user.name.includes("@")
        ? s.user.name
        : Auth.nameFromEmail(s.user.email)
      : "";
  },

  _demoUser(email, patch) {
    const all = JSON.parse(localStorage.getItem("demo_users") || "{}"),
      k = String(email).trim().toLowerCase();
    let u = all[k];
    if (typeof u === "string") u = { name: u };
    u = { ...(u || {}), ...(patch || {}) };
    if (patch) {
      all[k] = u;
      localStorage.setItem("demo_users", JSON.stringify(all));
    }
    return u;
  },
  _authed(path, body) {
    const s = Auth.session();
    if (!s) return Promise.reject(new Error("Please log in again."));
    return Auth._post(path, body, s.token);
  },

  _demoLogin(user) {
    return Auth._save({ token: "demo", user });
  },
  _save(res) {
    localStorage.setItem(SESSION_KEY, JSON.stringify(res));
    return res;
  },
  async _post(path, body, token) {
    const r = await fetch(CONFIG.API_BASE + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {})
      },
      body: JSON.stringify(body)
    });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && token) Auth.logout();
    if (!r.ok) throw new Error(data.error || "Request failed (" + r.status + ")");
    return data;
  }
};
