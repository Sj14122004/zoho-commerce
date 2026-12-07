function mountCaptcha(el, opts = {}) {
  el.classList.add("captcha");
  el.innerHTML =
    `<div class="captcha-row"><img alt="Security code"><button type="button"` +
    ` class="captcha-new" title="Show a new code" aria-label="Show a new code">↻</button></div>
    <input class="captcha-input" placeholder="Type the code shown above" maxlength="6"` +
    ` autocomplete="off" autocapitalize="characters" spellcheck="false">`;
  const img = el.querySelector("img"),
    input = el.querySelector("input");
  let token = "",
    demoCode = "";

  async function reset() {
    input.value = "";
    token = "";
    img.removeAttribute("src");
    try {
      let svg;
      if (DEMO) {
        const c = "ABCDEFGHJKMNPQRSTUVWXYZ23456789",
          r = crypto.getRandomValues(new Uint8Array(5));
        demoCode = Array.from(r, (b) => c[b % c.length]).join("");
        svg = demoCaptchaSvg(demoCode);
      } else {
        const res = await Auth._post("/captcha", {});
        token = res.token;
        svg = res.svg;
      }
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    } catch {
      img.alt = "Could not load the code – press ↻";
    }
  }
  el.querySelector(".captcha-new").onclick = reset;
  if (!opts.lazy) reset();

  return {
    reset,
    payload() {
      const answer = input.value.trim().toUpperCase();
      if (!answer) throw new Error("Please type the security code.");
      if (DEMO) {
        if (answer !== demoCode) throw new Error("Incorrect code. Please type the new code.");
        return {};
      }
      return { captcha_token: token, captcha_answer: answer };
    }
  };
}

function demoCaptchaSvg(code) {
  const r = (a, b) => a + Math.random() * (b - a);
  let s =
    '<svg xmlns="http://www.w3.org/2000/svg" width="170" height="54" viewBox="0 0 170 54"><rect' +
    ' width="170" height="54" fill="#eef3f6"/>';
  for (let i = 0; i < 6; i++)
    s +=
      `<line x1="${r(0, 170)}" y1="${r(0, 54)}" x2="${r(0, 170)}" y2="${r(0, 54)}"` +
      ` stroke="#8fb0c2" stroke-width="${r(1, 2)}"/>`;
  [...code].forEach((c, i) => {
    const x = 18 + i * 29 + r(-3, 3),
      y = 37 + r(-5, 5);
    s +=
      `<text x="${x}" y="${y}" font-family="Georgia,serif" font-size="${r(26, 32)}"` +
      ` font-weight="700" fill="#0b3a5e" transform="rotate(${r(-22, 22)} ${x} ${y})">${c}</text>`;
  });
  for (let i = 0; i < 25; i++)
    s += `<circle cx="${r(0, 170)}" cy="${r(0, 54)}" r="1.2" fill="#5d8aa3"/>`;
  return s + "</svg>";
}
