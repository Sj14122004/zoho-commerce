// Mobile menu
const menuBtn = document.getElementById("menuBtn");
const menu = document.getElementById("menu");
if (menuBtn && menu) {
  menuBtn.addEventListener("click", () => menu.classList.toggle("open"));
  menu.addEventListener("click", e => { if (e.target.tagName === "A") menu.classList.remove("open"); });
}

// Landing page: featured nodes preview
const preview = document.getElementById("preview");
if (preview) {
  FORMULATIONS.forEach(f => {
    const el = document.createElement("article");
    el.className = "card node-card";
    el.innerHTML = nodeCardHTML(f, false);
    preview.appendChild(el);
  });
}
