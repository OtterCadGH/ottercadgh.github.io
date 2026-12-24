/* The upload page. Copyright (C) 2026 nspired Hackers. GNU GPL v3 or later, see LICENSE. */
(function () {
  "use strict";
  const $ = id => document.getElementById(id), el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const DIRS = { link: "/nternet-Link", standard: "/OtterCAD apps", ndless: "/Ndless apps" };
  /* Which Ndless installer goes with which calculator software, from the Ndless r2023 guide */
  const LONG = "ndless_installer_4.5.5-6.2.0-6.4.0.tns", CLOSE = "Open {f}, then close it with ctrl + W.";
  const NDLESS = [
    { os: "6.4.0.74", cx2: true, files: [LONG], open: "Open {f}, press any letter key and wait." }, { os: "6.2.0.333", cx2: true, files: [LONG], open: "Open {f}, press any letter key and wait." },
    { os: "5.3.0.564", cx2: true, files: ["ndless_installer_5.2.0-5.3.0.tns"], open: "Open {f} and wait." }, { os: "5.2.0.771", cx2: true, files: ["ndless_installer_5.2.0-5.3.0.tns"], open: "Open {f} and wait." },
    { os: "4.5.5.79", cx2: false, files: [LONG], first: "Look up your boot1 version: home, 5 Settings, 4 Status, then About. Write it down.", open: "Open {f}, press the key it shows for your boot1 version and wait." },
    { os: "4.5.4.48", cx2: false, files: ["ndless_installer_4.5.3-4.5.4.tns"], open: "Open {f} and wait." }, { os: "4.5.3.14", cx2: false, files: ["ndless_installer_4.5.3-4.5.4.tns"], open: "Open {f} and wait." },
    { os: "4.5.0.1180", cx2: false, files: ["ndless_installer_4.5.0.tns"], open: "Open {f} and wait." }, { os: "4.4.0.532", cx2: false, files: ["ndless_installer_4.4.0.tns"], open: CLOSE },
    { os: "4.2.0.532", cx2: false, files: ["ndless_installer_4.2.0_cx.tns", "ndless_installer_4.2.0_cascx.tns"], open: "Open the installer ending in _cx, or _cascx on a CAS model, then close it with ctrl + W." },
    { os: "4.0.3.93", cx2: false, files: ["ndless_installer_4.0.3_cx.tns", "ndless_installer_4.0.3_cascx.tns"], open: "Open the installer ending in _cx, or _cascx on a CAS model, then close it with ctrl + W." }];
  /* The calculator reports its software as major.minor.build, without the third number */
  const ndlessFor = (os, cx2) => { const p = String(os).split(".").map(Number), major = p[0], build = p[p.length - 1]; return NDLESS.find(n => { const q = n.os.split(".").map(Number); return n.cx2 === cx2 && q[0] === major && q[3] === build && (p[1] === q[1] || p[1] === q[1] * 10 + q[2]); }); };
  let calc = null, soft = "", ndFiles = null, tab = "standard", path = "", items = [], busy = false, apps = [];
  const kb = n => n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB" : (n / 1048576).toFixed(1) + " MB";
  const TEXT = {
    DRIVER: "Your computer blocked the connection. On Windows, an original CX (not CX II) needs a different USB driver first: see the help below. On Linux, your user needs permission to use USB devices.",
    IN_USE: "Something else is using the calculator. Close TI's software and any other calculator tabs, unplug the cable, plug it back in and try again.",
    NO_ANSWER: "The calculator did not answer. Turn it on, unplug the cable, plug it back in, then connect again.",
    LOST: "The connection dropped. Check the cable, then connect again.", TIMEOUT: "The calculator stopped answering. Unplug it, plug it back in and connect again.",
    BAD_REPLY: "The calculator sent something unexpected. Unplug it, plug it back in and connect again.", BUSY: "The calculator is busy. Go to its home screen and try again.",
    REFUSED: "The calculator refused that. It may be out of space, or in Press-to-Test mode.", NOT_FOUND: "That is no longer on the calculator.", EXISTS: "That name is already taken.",
    BAD_APP: "That app did not download correctly, so it was not sent. Reload the page and try again."
  };
  const say = (text, kind = "") => { $("status").textContent = text; $("status").className = kind; };
  const bar = part => { $("bar").hidden = part == null; if (part != null) $("bar").value = part; };
  const count = name => { try { window.umami && window.umami.track(name); } catch (e) {} };

  function ask(title, text, yes, input) {
    const d = $("ask"); $("askTitle").textContent = title; $("askText").textContent = text; $("askYes").textContent = yes;
    $("askInput").hidden = !input; $("askInput").value = ""; d.returnValue = ""; d.showModal();
    return new Promise(done => d.addEventListener("close", () => done(d.returnValue === "yes" ? (input ? $("askInput").value.trim() : true) : false), { once: true }));
  }
  function refresh() {
    document.body.classList.toggle("on", !!calc); document.body.classList.toggle("busy", busy);
    $("connect").hidden = !!calc; $("leave").hidden = !calc; $("connect").disabled = busy;
    document.querySelectorAll("[data-calc]").forEach(b => { b.disabled = !calc || busy; }); $("ndSend").disabled = !calc || busy || !$("ndSend").dataset.ready;
    $("needs").hidden = !!calc;
  }
  /* One job at a time. If the link is gone, go back to the start */
  async function job(work) {
    if (busy) return; busy = true; refresh();
    try { await work(); }
    catch (e) { say(TEXT[e.code] || "That did not work: " + e.message, "bad"); if (["LOST", "TIMEOUT", "BAD_REPLY", "NO_ANSWER", "IN_USE", "DRIVER"].includes(e.code)) drop(); }
    finally { busy = false; bar(null); refresh(); }
  }
  function drop() { if (calc) calc.close(); calc = null; soft = ""; items = []; path = ""; $("who").textContent = "No calculator connected"; $("about").textContent = "Plug it in with its USB cable and turn it on."; draw(); refresh(); drawNdless(); }

  async function start(dev) {
    await job(async () => {
      say("Connecting...");
      const c = new Nspire(dev); await c.open(); const i = await c.info(); calc = c; soft = i.os;
      $("who").textContent = c.cx2 ? "TI-Nspire CX II connected" : "TI-Nspire connected";
      $("about").textContent = "Software " + i.os + ", " + kb(i.free) + " free";
      await open(""); say("Ready.", "good"); drawNdless(); count("Upload: connected");
    });
  }
  async function open(p) { items = (await calc.list(p)).sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name)); path = p; draw(); }

  function draw() {
    const crumbs = $("crumbs"); crumbs.replaceChildren(); let so = "";
    const step = (name, to, last) => { const b = el("button", { type: "button", textContent: name, onclick: () => job(() => open(to)) }); b.dataset.calc = ""; if (last) b.setAttribute("aria-current", "page"); crumbs.append(b); };
    const parts = path.split("/").filter(Boolean); step("My Documents", "", !parts.length); parts.forEach((x, i) => { so += "/" + x; step(x, so, i === parts.length - 1); });
    const list = $("files"); list.replaceChildren();
    if (!calc) return;
    if (!items.length) list.append(el("li", { className: "none", textContent: "This folder is empty." }));
    for (const f of items) {
      const full = path + "/" + f.name, act = (text, fn, label) => { const b = el("button", { type: "button", textContent: text, onclick: fn }); b.dataset.calc = ""; b.setAttribute("aria-label", label); return b; };
      const name = f.dir ? act(f.name, () => job(() => open(full)), "Open folder " + f.name) : el("span", { textContent: f.name }); name.className = "name" + (f.dir ? " dir" : "");
      const right = f.dir ? [act("Open", () => job(() => open(full)), "Open folder " + f.name)] : [el("small", { textContent: kb(f.size) }), act("Save to computer", () => job(() => save(f, full)), "Save " + f.name + " to this computer")];
      list.append(el("li", {}, name, el("span", { className: "acts" }, ...right, act("Delete", () => del(f, full), "Delete " + f.name))));
    }
    refresh();
  }
  async function save(f, full) {
    say("Copying " + f.name + "..."); const b = await calc.receive(full, (a, n) => bar(a / n));
    const a = el("a", { href: URL.createObjectURL(new Blob([b])), download: f.name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); say("Saved " + f.name + " to your computer.", "good");
  }
  async function del(f, full) {
    if (!await ask("Delete " + f.name + "?", f.dir ? "Only an empty folder can be deleted. This cannot be undone." : "It is removed from the calculator. This cannot be undone.", "Delete")) return;
    job(async () => { if (f.dir) { if ((await calc.list(full)).length) return say(f.name + " is not empty. Delete what is inside first.", "bad"); await calc.rmdir(full); } else await calc.remove(full); await open(path); say("Deleted " + f.name + ".", "good"); });
  }
  async function put(dir, name, bytes, extra) {
    const there = (await calc.list(dir)).some(x => !x.dir && x.name.toLowerCase() === name.toLowerCase());
    if (there && !await ask("Replace " + name + "?", "It is already on the calculator. " + (extra || "The old version will be lost."), "Replace")) return false;
    say("Sending " + name + "..."); bar(0); await calc.send(dir + "/" + name, bytes, (a, n) => bar(a / n)); return true;
  }
  function sendFiles(list) {
    const files = [...list]; if (!files.length) return;
    if (!calc) return say("Connect a calculator first.", "bad");
    const good = files.filter(f => /\.tns$/i.test(f.name)), skipped = files.length - good.length;
    if (!good.length) return say("Only .tns documents can be sent.", "bad");
    job(async () => {
      let n = 0; for (const f of good) if (await put(path, f.name.replace(/[\/\\:*?"<>|]/g, "_"), new Uint8Array(await f.arrayBuffer()))) n++;
      await open(path); say((n === 1 ? "1 document sent." : n + " documents sent.") + (skipped ? " Skipped " + skipped + " that are not .tns documents." : ""), n ? "good" : ""); if (n) count("Upload: own document");
    });
  }
  const checked = async (url, sha256) => {
    const r = await fetch(url); if (!r.ok) throw new NspireError("BAD_APP"); const b = new Uint8Array(await r.arrayBuffer());
    const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map(x => x.toString(16).padStart(2, "0")).join("");
    if (h !== sha256) throw new NspireError("BAD_APP"); return b;
  };
  const urlOf = a => a.path || "apps/" + a.file, nice = dir => dir.slice(1).replace("/", ", then ");
  async function folder(dir) { let so = ""; for (const part of dir.split("/").filter(Boolean)) { so += "/" + part; try { await calc.mkdir(so); } catch (e) { if (e.code !== "EXISTS") throw e; } } return dir; }
  const wrongModel = a => { if (a.only === "cx" && calc.cx2) { say(a.title + " is only for the original CX. It is not made for a CX II.", "bad"); return true; } if (a.only === "cx2" && !calc.cx2) { say(a.title + " needs a CX II. It does not run on the original CX.", "bad"); return true; } return false; };
  function sendApp(a) {
    job(async () => {
      if (wrongModel(a)) return;
      say("Getting " + a.title + "..."); const b = await checked(urlOf(a), a.sha256), dir = await folder(a.dir || DIRS[a.kind]);
      if (!await put(dir, a.file, b, "Anything you saved inside the old one, such as settings, will be lost.")) return say("");
      await open(dir); say(a.title + " is on your calculator, in the " + nice(dir) + " folder." + (a.kind === "ndless" ? " Start Ndless before you open it." : ""), "good"); count("Upload: " + a.title);
    });
  }
  /* A file the person downloaded from its author: it goes where that app belongs */
  function sendOwn(a, file) {
    if (!calc) return say("Connect a calculator first.", "bad");
    if (!/\.tns$/i.test(file.name)) return say(/\.(zip|rar|7z)$/i.test(file.name) ? "Unzip that first, then choose the .tns file inside." : "Choose the .tns file.", "bad");
    if (a.file && file.name.toLowerCase() !== a.file.toLowerCase()) return say("That is " + file.name + ". This one needs " + a.file + ".", "bad");
    job(async () => {
      if (wrongModel(a)) return;
      if (a.warn && !await ask("Send " + a.title + "?", a.warn, "Send it")) return say("");
      const dir = await folder(a.dir || DIRS[a.kind]);
      if (!await put(dir, a.file || file.name, new Uint8Array(await file.arrayBuffer()))) return say("");
      await open(dir); say(a.title + " is on your calculator, in the " + nice(dir) + " folder." + (a.dir === "/ndless/startup" ? " Restart the calculator with Ndless installed to run it." : " Start Ndless before you open it."), "good"); count("Upload: " + a.title);
    });
  }
  /* The same, for an app made of several files that have to sit in one folder */
  function sendSet(a, list) {
    if (!calc) return say("Connect a calculator first.", "bad");
    const picked = a.files.map(name => ({ name, file: [...list].find(f => f.name.toLowerCase() === name.toLowerCase()) })).filter(p => p.file);
    if (!picked.length) return say("Choose the .tns files you downloaded: " + a.files.join(", ") + ".", "bad");
    job(async () => {
      if (wrongModel(a)) return;
      const dir = a.dir || DIRS[a.kind]; let there = [];
      try { there = (await calc.list(dir)).map(x => x.name.toLowerCase()); } catch (e) { if (e.code !== "NOT_FOUND") throw e; }
      const missing = a.need.filter(n => !there.includes(n) && !picked.some(p => p.name === n));
      if (missing.length) return say(a.title + " also needs " + missing.join(" and ") + ". Choose all the files together.", "bad");
      const size = picked.filter(p => !there.includes(p.name)).reduce((n, p) => n + p.file.size, 0), { free } = await calc.info();
      if (size > free) return say(a.title + " needs " + kb(size) + ", but the calculator has " + kb(free) + " free.", "bad");
      await folder(dir); let n = 0;
      for (const p of picked) if (await put(dir, p.name, new Uint8Array(await p.file.arrayBuffer()))) n++;
      await open(dir); if (!n) return say("");
      say(a.title + " is on your calculator, " + n + (n === 1 ? " file" : " files") + " in the " + nice(dir) + " folder. Start Ndless, then open " + a.file.replace(/\.tns$/, "") + ".", "good"); count("Upload: " + a.title);
    });
  }
  const TIPS = {
    link: ["nternet-Link", "This app needs an nternet-Link, a small Wi-Fi module that plugs into the top of the calculator. Without one it opens, but it cannot connect."],
    solo: ["Works on its own", "Works on any TI-Nspire CX or CX II. The online parts need an nternet-Link."],
    ndless: ["Needs Ndless", "This app only opens after Ndless is installed and running. Get it from the Ndless tab first."]
  };
  let tipId = 0;
  function badge(kind) {
    const id = "tip" + ++tipId, b = el("button", { type: "button", className: "badge " + kind, textContent: TIPS[kind][0] }); b.setAttribute("aria-describedby", id);
    const t = el("span", { className: "tip", id, textContent: TIPS[kind][1] }); t.setAttribute("role", "tooltip");
    b.onkeydown = e => { if (e.key === "Escape") b.blur(); };
    return el("span", { className: "tipwrap" }, b, t);
  }
  function card(a) {
    const acts = el("span", { className: "acts" });
    if (a.get) {
      const g = el("a", { href: a.get, target: "_blank", rel: "noopener", textContent: "1. Get it" }); g.setAttribute("aria-label", "Get " + a.title + " from its author, opens in a new tab");
      const pick = el("input", { type: "file", hidden: true, multiple: !!a.files }); pick.onchange = () => { if (pick.files[0]) a.files ? sendSet(a, pick.files) : sendOwn(a, pick.files[0]); pick.value = ""; };
      const b = el("button", { type: "button", className: "send", textContent: a.files ? "2. Send the files" : "2. Send the file", onclick: () => pick.click() }); b.dataset.calc = ""; b.setAttribute("aria-label", "Choose the " + a.title + (a.files ? " files" : " file") + " you downloaded and send " + (a.files ? "them" : "it"));
      acts.append(g, pick, b);
    } else {
      const d = el("a", { href: urlOf(a), download: a.file, textContent: "Download" }); d.setAttribute("aria-label", "Download " + a.title + " as a .tns file");
      const b = el("button", { type: "button", className: "send", textContent: "Send", onclick: () => sendApp(a) }); b.dataset.calc = ""; b.setAttribute("aria-label", "Send " + a.title + " to the calculator"); acts.append(d, b);
    }
    const by = el("span", { className: "by" }, "by ", /^https:\/\//.test(a.link || "") ? el("a", { href: a.link, textContent: a.author, rel: "noopener" }) : a.author);
    if (a.lic) by.append(", " + a.lic);
    const body = el("div", { className: "body" }, el("div", { className: "top" }, el("h3", { textContent: a.title })), by, el("p", { textContent: a.blurb }));
    if (a.kind !== "standard") body.querySelector(".top").append(badge(a.kind === "ndless" ? "ndless" : a.solo ? "solo" : "link"));
    if (a.note) body.append(el("p", { className: "note", textContent: a.note }));
    body.append(acts); const li = el("li", { className: "card" }); if (a.img) li.append(el("img", { src: a.img, alt: "", width: 636, height: 424, loading: "lazy" })); li.append(body); return li;
  }
  function drawApps() { for (const k of ["standard", "link", "ndless"]) $("list-" + k).replaceChildren(...apps.filter(a => (a.tab || a.kind || "link") === k).map(card)); $("list-ai").replaceChildren(...apps.filter(a => a.ai).map(card)); refresh(); }

  /* ---- Ndless ---- */
  const chosen = () => NDLESS.find(n => n.os === $("osPick").value);
  function drawNdless() {
    const auto = calc && ndlessFor(soft, calc.cx2), box = $("ndState"), mine = calc && !auto && chosen(), n = auto || chosen(), ready = auto || (mine && mine.cx2 === calc.cx2 ? mine : null);
    if (auto) $("osPick").value = auto.os;
    $("osRow").hidden = !!auto;
    box.className = calc && !auto ? "bad" : auto ? "good" : "";
    box.textContent = !calc ? "Connect a calculator and this page picks the right files, or choose its software version here." : auto ? "Your " + (calc.cx2 ? "CX II" : "CX") + " has software " + auto.os + ". Ndless works with it." : "Your " + (calc.cx2 ? "CX II" : "CX") + " has software " + soft + ", which does not match any Ndless installer. The newest it supports is " + (calc.cx2 ? "6.4.0.74 on a CX II" : "4.5.5.79 on a CX") + ". If Settings, Status, About on the calculator shows one from this list, choose it.";
    if (mine && !ready) box.textContent = "That version is for the " + (mine.cx2 ? "CX II" : "original CX") + ", but a " + (calc.cx2 ? "CX II" : "CX") + " is connected.";
    $("ndSend").disabled = !ready || busy; $("ndSend").dataset.ready = ready ? "1" : "";
    const steps = $("ndSteps"), files = $("ndFiles"); steps.replaceChildren(); files.replaceChildren(); $("ndHow").hidden = !n; if (!n) return;
    const step = t => { const li = el("li"); const p = t.split("{f}"); li.append(p[0]); if (p.length > 1) li.append(el("strong", { textContent: n.files[0].replace(/\.tns$/, "") }), p[1]); steps.append(li); };
    if (n.first) step(n.first);
    step("On the calculator, go to My Documents and open the folder called ndless."); step(n.open); step("If it restarts or shows an error, try again. It can take a few tries."); step("When it says Ndless is installed, you are done. Do this again any time the calculator fully restarts.");
    for (const f of [...n.files, "ndless_resources.tns", "ndless.cfg.tns"]) files.append(el("li", {}, el("a", { href: "ndless/" + f, download: f, textContent: f })));
  }
  function sendNdless() {
    const n = calc && (ndlessFor(soft, calc.cx2) || chosen()); if (!n || n.cx2 !== calc.cx2) return;
    job(async () => {
      if (!await ask("Send Ndless?", "Ndless is free software by the Ndless team, not by TI or us. It lets the calculator run programs TI did not approve. Save your documents to this computer first, and never use it on an exam.", "Send Ndless")) return say("");
      say("Getting Ndless..."); if (!ndFiles) ndFiles = await (await fetch("ndless/files.json")).json();
      const names = [...n.files, "ndless_resources.tns", "ndless.cfg.tns"], data = [];
      for (const f of names) data.push(await checked("ndless/" + f, ndFiles[f].sha256));       // all of it is checked before anything is sent
      const dir = await folder("/ndless"), there = (await calc.list(dir)).map(x => x.name.toLowerCase()); let done = 0;
      for (let i = 0; i < names.length; i++) {
        if (names[i] === "ndless.cfg.tns" && there.includes(names[i])) continue;                 // keep the person's own settings
        say("Sending " + names[i] + "..."); bar(0); await calc.send(dir + "/" + names[i], data[i], (a, z) => bar(a / z)); done++;
      }
      await open(dir); say("Ndless is on your calculator, " + done + " files. Now follow the steps below on the calculator.", "good"); count("Upload: Ndless"); $("ndHow").scrollIntoView({ block: "nearest" });
    });
  }
  function show(t, focus) {
    if (!$("panel-" + t)) t = "standard"; tab = t;
    for (const b of document.querySelectorAll("[role=tab]")) { const on = b.dataset.tab === t; b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; $("panel-" + b.dataset.tab).hidden = !on; if (on && focus) b.focus(); }
  }

  addEventListener("DOMContentLoaded", async () => {
    draw();
    const tabs = [...document.querySelectorAll("[role=tab]")], where = () => location.hash.slice(1);
    tabs.forEach((b, i) => { b.onclick = () => { show(b.dataset.tab); history.replaceState(null, "", "#" + b.dataset.tab); }; b.onkeydown = e => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); const t = tabs[(i + d + tabs.length) % tabs.length].dataset.tab; show(t, true); history.replaceState(null, "", "#" + t); } }; });
    show(where()); addEventListener("hashchange", () => show(where()));
    document.querySelectorAll("[data-go]").forEach(b => { b.onclick = e => { e.preventDefault(); show(b.dataset.go, true); history.replaceState(null, "", "#" + b.dataset.go); document.querySelector("[role=tablist]").scrollIntoView({ block: "nearest" }); }; });
    $("osPick").append(el("option", { value: "", textContent: "Choose..." }), ...NDLESS.map(n => el("option", { value: n.os, textContent: (n.cx2 ? "CX II, " : "CX, ") + n.os }))); $("osPick").onchange = drawNdless; $("ndSend").onclick = sendNdless; drawNdless();
    if (!Nspire.supported) { $("connect").hidden = true; $("unsupported").hidden = false; document.body.classList.add("cannot"); }
    else {
      $("connect").onclick = async () => { let d; try { d = await Nspire.ask(); } catch (e) { return say(e.name === "NotFoundError" ? "No calculator was picked." : "Your browser blocked USB: " + e.message, e.name === "NotFoundError" ? "" : "bad"); } start(d); };
      navigator.usb.addEventListener("disconnect", e => { if (calc && e.device === calc.dev) { drop(); say("Calculator unplugged."); } });
    }
    $("leave").onclick = () => { drop(); say("Disconnected. You can unplug the cable."); };
    $("pick").onchange = e => { sendFiles(e.target.files); e.target.value = ""; };
    $("choose").onclick = () => $("pick").click();
    $("mkdir").onclick = async () => { const n = await ask("New folder", "Name", "Create", true); if (n) job(async () => { const x = n.replace(/[\/\\:*?"<>|]/g, "_"); await calc.mkdir(path + "/" + x); await open(path); say("Created " + x + ".", "good"); }); };
    const z = $("drop"); addEventListener("dragover", e => e.preventDefault()); addEventListener("drop", e => { e.preventDefault(); z.classList.remove("over"); if (e.dataTransfer.files.length) sendFiles(e.dataTransfer.files); });
    z.addEventListener("dragenter", () => z.classList.add("over")); z.addEventListener("dragleave", e => { if (!z.contains(e.relatedTarget)) z.classList.remove("over"); });
    addEventListener("beforeunload", e => { if (busy) e.preventDefault(); });
    try { apps = await (await fetch("apps.json")).json(); } catch (e) { $("list-standard").textContent = "The app list did not load. Reload the page."; return; }
    drawApps();
  });
})();
