// Visitor counts for the site owner: Umami, no cookies, no personal data.
// Dashboard: cloud.umami.is
const UMAMI_ID = "af45edb4-2670-42cd-8935-115d067731cd";
(function () {
  if (!UMAMI_ID || location.hostname !== "ottercadgh.github.io") return;
  const s = document.createElement("script");
  s.defer = true; s.src = "https://cloud.umami.is/script.js"; s.dataset.websiteId = UMAMI_ID;
  document.head.append(s);
  const send = name => { try { window.umami && window.umami.track(name); } catch (e) {} };
  document.addEventListener("click", e => {
    const a = e.target.closest("a"), q = e.target.closest(".qa summary");
    if (q) { if (!q.parentElement.open) send("FAQ: " + q.textContent.trim().slice(0, 42)); return; }
    if (!a) return;
    if (a.hasAttribute("data-buy")) return send("Click: Coming soon");
    const u = a.href;
    if (u.includes("discord.gg")) send("Click: Discord");
    else if (u.includes("ko-fi.com")) send("Click: Ko-fi");
    else if (/app_(\w+)\.lua/.test(u)) send("Click: code for " + u.match(/app_(\w+)\.lua/)[1]);
    else if (u.endsWith("/upload/")) send("Click: Send files");
    else if (u.includes("github.com")) send("Click: GitHub");
  });
  // How far down the home page people get, once per section and visit
  const seen = new Set(), eye = new IntersectionObserver(list => list.forEach(x => {
    if (x.isIntersecting && !seen.has(x.target.id)) { seen.add(x.target.id); send("Saw: " + x.target.id); }
  }), { rootMargin: "-45% 0px -45% 0px" });
  ["ai", "apps", "specs", "buy"].forEach(id => { const el = document.getElementById(id); if (el) eye.observe(el); });
})();
