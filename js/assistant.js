(function () {
  const history = [];
  let reg = null;
  const STEPS = [
    { key: "name", ask: "What is your full name?" },
    { key: "email", ask: "What is your work email? (the admin will use it to contact you)" },
    { key: "company", ask: "Which company do you represent?" },
    { key: "phone", ask: "What is your phone number? (with country code, e.g. +91 98765 43210)" },
    {
      key: "password",
      ask:
        "Choose a password (min 8 characters). It is sent securely to the server and never" +
        " shared with the AI."
    }
  ];

  const { localAnswer, AI_CONTEXT } = AssistantKB;

  const el = (tag, cls, txt) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt) e.textContent = txt;
    return e;
  };
  const fab = el("button", "ai-fab", "💬 Ask JollyRx");
  const panel = el("div", "ai-panel");
  const head = el("div", "ai-head");
  head.innerHTML = "<div><b>JollyRx Assistant</b><small>Ask a question or register</small></div>";
  const close = el("button", "", "×");
  close.setAttribute("aria-label", "Close");
  head.appendChild(close);
  const msgs = el("div", "ai-msgs");
  const form = el("form", "ai-form");
  const input = el("input");
  input.placeholder = "Type a message…";
  input.maxLength = 300;
  input.autocomplete = "off";
  form.append(input, el("button", "", "Send"));
  form.lastChild.type = "submit";
  panel.append(head, msgs, form);
  document.body.append(fab, panel);

  const OPENED_KEY = "ai_opened";
  const teaser = el("button", "ai-teaser");
  teaser.type = "button";
  teaser.innerHTML =
    '<span>👋 Need help? Ask me or register here</span><b aria-label="Dismiss">×</b>';
  document.body.appendChild(teaser);
  function calmDown() {
    fab.classList.remove("ai-attn");
    teaser.classList.remove("show");
    sessionStorage.setItem(OPENED_KEY, "1");
  }
  if (!sessionStorage.getItem(OPENED_KEY)) {
    fab.classList.add("ai-attn");
    setTimeout(() => {
      if (!sessionStorage.getItem(OPENED_KEY)) teaser.classList.add("show");
    }, 3000);
  }
  teaser.addEventListener("click", (e) => {
    if (e.target.tagName === "B") {
      teaser.classList.remove("show");
      return;
    }
    fab.click();
  });

  const say = (text, who) => {
    const m = el("div", "ai-m " + who, text);
    msgs.appendChild(m);
    msgs.scrollTop = msgs.scrollHeight;
    return m;
  };
  const bot = (t) => say(t, "bot");
  function chips(list) {
    const box = el("div", "ai-chips");
    list.forEach(([label, fn]) => {
      const b = el("button", "", label);
      b.type = "button";
      b.onclick = () => {
        box.remove();
        fn();
      };
      box.appendChild(b);
    });
    msgs.appendChild(box);
    msgs.scrollTop = msgs.scrollHeight;
  }

  function menu() {
    const opts = [
      ["What is JollyRx?", () => ask("What is JollyRx?")],
      ["How do RFQs work?", () => ask("How do RFQs work?")]
    ];
    if (Auth.session())
      opts.unshift(["Go to formulations", () => (location.href = "catalog.html")]);
    else {
      opts.unshift(["Register as buyer", startReg]);
      opts.push(["I have an account", () => (location.href = "login.html")]);
    }
    chips(opts);
  }

  const REGISTER_INTENT = new RegExp(
    [
      String.raw`\b(regist\w*|sign\s?-?up|enrol\w*|onboard\w*`,
      String.raw`|(create|open|make|need|want|get)\s+(an?\s+|my\s+)?(buyer\s+)?account`,
      String.raw`|new\s+(buyer|account|user)|become\s+a\s+(buyer|member|customer)`,
      String.raw`|join\s+(jollyrx|as|the))\b`
    ].join(""),
    "i"
  );

  function startReg(echo = "Register as buyer") {
    if (Auth.session()) {
      bot("You are already logged in.");
      return;
    }
    reg = { step: 0, data: {} };
    if (echo) say(echo, "me");
    bot("Great, let's set up your buyer account. Type “cancel” anytime to stop.");
    prompt();
  }
  function prompt() {
    const s = STEPS[reg.step];
    bot(s.ask);
    input.type = s.key === "password" ? "password" : "text";
    input.placeholder = s.key === "password" ? "Password" : "Type here…";
    input.focus();
  }
  function endReg() {
    reg = null;
    input.type = "text";
    input.placeholder = "Type a message…";
  }

  function handleReg(text) {
    const s = STEPS[reg.step];
    if (/^cancel$/i.test(text)) {
      say("cancel", "me");
      endReg();
      bot("Registration cancelled.");
      menu();
      return;
    }
    if (s.key === "email" && !/^\S+@\S+\.\S+$/.test(text)) {
      say(text, "me");
      bot("That doesn't look like a valid email. Try again.");
      return;
    }
    if (
      s.key === "phone" &&
      (!/^\+?[\d\s().-]{7,20}$/.test(text) || text.replace(/\D/g, "").length < 7)
    ) {
      say(text, "me");
      bot(
        "That doesn't look like a valid phone number. Include the country code," +
          " e.g. +91 98765 43210."
      );
      return;
    }
    if (s.key === "password" && text.length < 8) {
      say("••••", "me");
      bot("Password must be at least 8 characters.");
      return;
    }
    if (s.key === "name" && text.length < 2) {
      say(text, "me");
      bot("Please enter your full name.");
      return;
    }
    say(s.key === "password" ? "••••••••" : text, "me");
    reg.data[s.key] = text;
    if (++reg.step < STEPS.length) return prompt();
    verifyAndSubmit();
  }

  function verifyAndSubmit() {
    input.type = "text";
    input.placeholder = "Type a message…";
    input.disabled = true;
    bot(
      "Last step: type the security code below, then I'll send your details to the admin for" +
        " approval."
    );
    const holder = el("div");
    msgs.appendChild(holder);
    const cap = mountCaptcha(holder);
    const go = el("div", "ai-chips");
    const b = el("button", "", "Submit registration");
    b.type = "button";
    go.appendChild(b);
    msgs.appendChild(go);
    msgs.scrollTop = msgs.scrollHeight;
    b.onclick = async () => {
      b.disabled = true;
      const d = reg.data;
      try {
        const res = await Auth.register(d.name, d.email, d.password, cap.payload(), d.company, d.phone);
        holder.remove();
        go.remove();
        endReg();
        input.disabled = false;
        if (res && res.pending)
          bot(
            "Thanks " +
              d.name.split(" ")[0] +
              ("! Your registration was sent to the admin for approval. You will get an email" +
                " once approved, then you can log in and request quotes.")
          );
        else
          bot(
            "You're registered and logged in (demo mode: approval is skipped until the server" +
              " is connected)."
          );
        menu();
      } catch (err) {
        b.disabled = false;
        cap.reset();
        bot("Sorry: " + err.message);
      }
    };
  }

  async function ask(text) {
    say(text, "me");
    const wait = bot("…");
    try {
      let reply;
      if (!(CONFIG.API_BASE && CONFIG.AI_CHAT)) reply = localAnswer(text);
      else reply = (await Auth.chat(text, history, AI_CONTEXT)).reply || localAnswer(text);
      if (/^\s*\[REGISTER\]\s*$/i.test(reply)) {
        wait.remove();
        startReg(null);
        return;
      }
      history.push({ role: "user", content: text }, { role: "assistant", content: reply });
      wait.textContent = reply;
    } catch (err) {
      wait.textContent = localAnswer(text);
    }
    msgs.scrollTop = msgs.scrollHeight;
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const t = input.value.trim();
    input.value = "";
    if (!t) return;
    if (reg) return handleReg(t);
    if (REGISTER_INTENT.test(t)) return startReg(t);
    ask(t);
  });

  fab.onclick = () => {
    calmDown();
    panel.classList.toggle("open");
    if (panel.classList.contains("open") && !msgs.children.length) {
      bot(
        "Hi! I'm the JollyRx assistant. I can answer questions about the platform or register" +
          " you as a buyer."
      );
      menu();
    }
  };
  close.onclick = () => panel.classList.remove("open");
})();
