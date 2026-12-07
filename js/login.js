const form = document.getElementById("authForm");
const msg = document.getElementById("msg");
const nameRow = document.getElementById("nameRow");
const submitBtn = document.getElementById("submitBtn");
const cap = mountCaptcha(document.getElementById("captcha"));
let mode = "login";
const nextPage = () => {
  const n = new URLSearchParams(location.search).get("next") || "";
  return /^[\w-]+\.html(#[\w-]*)?$/.test(n) ? n : "catalog.html";
};

document.querySelectorAll(".tab").forEach((t) =>
  t.addEventListener("click", () => {
    mode = t.dataset.mode;
    document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === t));
    nameRow.hidden = mode === "login";
    document.getElementById("forgotLink").hidden = mode !== "login";
    form.elements.name.required = mode === "register";
    form.elements.phone.required = mode === "register";
    submitBtn.textContent = mode === "login" ? "Log in" : "Create account";
    msg.textContent = "";
  })
);

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  msg.style.color = "#5f7586";
  msg.textContent = "Please wait…";
  try {
    const f = form.elements;
    const captcha = cap.payload();
    if (mode === "login") await Auth.login(f.email.value, f.password.value, captcha);
    else {
      if (
        !/^\+?[\d\s().-]{7,20}$/.test(f.phone.value.trim()) ||
        f.phone.value.replace(/\D/g, "").length < 7
      )
        throw new Error("Enter a valid phone number (with country code, e.g. +91 98765 43210).");
      const res = await Auth.register(
        f.name.value,
        f.email.value,
        f.password.value,
        captcha,
        "",
        f.phone.value.trim()
      );
      if (res.pending) {
        msg.style.color = "#1c7c82";
        msg.textContent = res.message;
        form.reset();
        cap.reset();
        return;
      }
    }
    location.href = nextPage();
  } catch (err) {
    msg.style.color = "#b3261e";
    msg.textContent = err.message;
    cap.reset();
  }
});

const forgotForm = document.getElementById("forgotForm");
const forgotLink = document.getElementById("forgotLink");
const fStep1 = document.getElementById("fStep1"),
  fStep2 = document.getElementById("fStep2");
const fSubmit = document.getElementById("fSubmit"),
  fMsg = document.getElementById("fMsg");
const fCap = mountCaptcha(document.getElementById("fCaptcha"), { lazy: true });
let fEmail = "";
const fSay = (t, ok) => {
  fMsg.style.color = ok === undefined ? "#5f7586" : ok ? "#1c7c82" : "#b3261e";
  fMsg.textContent = t;
};

function showForgot(on) {
  form.hidden = on;
  forgotForm.hidden = !on;
  if (on) {
    fEmail = "";
    forgotForm.reset();
    fStep1.hidden = false;
    fStep2.hidden = true;
    forgotForm.elements.email.required = true;
    forgotForm.elements.otp.required =
      forgotForm.elements.password.required =
      forgotForm.elements.confirm.required =
        false;
    forgotForm.elements.email.value = form.elements.email.value;
    fSubmit.textContent = "Send code";
    fMsg.textContent = "";
    fCap.reset();
  } else {
    history.replaceState(null, "", location.pathname);
  }
}
function goStep2() {
  fStep1.hidden = true;
  fStep2.hidden = false;
  forgotForm.elements.email.required = false;
  forgotForm.elements.otp.required =
    forgotForm.elements.password.required =
    forgotForm.elements.confirm.required =
      true;
  document.getElementById("fEmail").textContent = fEmail;
  fSubmit.textContent = "Reset password";
  forgotForm.elements.otp.focus();
}
async function sendCode() {
  fSay("Sending code…");
  const res = await Auth.forgot(fEmail, fCap.payload());
  fSay(res.message, true);
  fCap.reset();
  goStep2();
}

forgotLink.addEventListener("click", (e) => {
  e.preventDefault();
  history.replaceState(null, "", "#forgot");
  showForgot(true);
});
document.getElementById("backToLogin").onclick = () => showForgot(false);
document.getElementById("resend").onclick = () => {
  fStep1.hidden = false;
  fStep2.hidden = true;
  forgotForm.elements.email.value = fEmail;
  forgotForm.elements.email.required = true;
  forgotForm.elements.otp.required =
    forgotForm.elements.password.required =
    forgotForm.elements.confirm.required =
      false;
  fSubmit.textContent = "Send code";
  fSay("Type the security code below, then press Send code.");
  fCap.reset();
};

forgotForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    if (!fStep1.hidden) {
      fEmail = forgotForm.elements.email.value.trim();
      await sendCode();
      return;
    }
    const f = forgotForm.elements;
    if (!/^\d{6}$/.test(f.otp.value.trim()))
      throw new Error("Enter the 6-digit code from your email.");
    if (f.password.value.length < 8) throw new Error("New password must be at least 8 characters.");
    if (f.password.value !== f.confirm.value) throw new Error("Passwords do not match.");
    fSay("Updating password…");
    const res = await Auth.resetPassword(fEmail, f.otp.value, f.password.value, fCap.payload());
    showForgot(false);
    form.elements.email.value = fEmail;
    msg.style.color = "#1c7c82";
    msg.textContent = res.message;
    cap.reset();
  } catch (err) {
    fSay(err.message, false);
    fCap.reset();
  }
});

if (location.hash === "#forgot") showForgot(true);
