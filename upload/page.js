/* The upload page. Copyright (C) 2026 nspired Hackers. GNU GPL v3 or later, see LICENSE. */
(function () {
  "use strict";
  const $ = id => document.getElementById(id), el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const APP_DIR = "/nternet-Link";
  let calc = null, path = "", items = [], busy = false, apps = [];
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
    document.querySelectorAll("[data-calc]").forEach(b => { b.disabled = !calc || busy; });
    $("needs").hidden = !!calc;
  }
  /* One job at a time. If the link is gone, go back to the start */
  async function job(work) {
    if (busy) return; busy = true; refresh();
    try { await work(); }
    catch (e) { say(TEXT[e.code] || "That did not work: " + e.message, "bad"); if (["LOST", "TIMEOUT", "BAD_REPLY", "NO_ANSWER", "IN_USE", "DRIVER"].includes(e.code)) drop(); }
    finally { busy = false; bar(null); refresh(); }
  }
  function drop() { if (calc) calc.close(); calc = null; items = []; path = ""; $("who").textContent = "No calculator connected"; $("about").textContent = "Plug it in with its USB cable and turn it on."; draw(); refresh(); }

  async function start(dev) {
    await job(async () => {
      say("Connecting...");
      const c = new Nspire(dev); await c.open(); const i = await c.info(); calc = c;
      $("who").textContent = c.cx2 ? "TI-Nspire CX II connected" : "TI-Nspire connected";
      $("about").textContent = "Software " + i.os + ", " + kb(i.free) + " free";
      await open(""); say("Ready.", "good"); count("Upload: connected");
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
  const bytesOf = async a => {
    const b = a.data ? Uint8Array.from(atob(a.data), c => c.charCodeAt(0)) : new Uint8Array(await (await fetch("apps/" + a.file)).arrayBuffer());
    const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map(x => x.toString(16).padStart(2, "0")).join("");
    if (h !== a.sha256) throw new NspireError("BAD_APP"); return b;
  };
  function sendApp(a) {
    job(async () => {
      say("Getting " + a.title + "..."); const b = await bytesOf(a);
      try { await calc.mkdir(APP_DIR); } catch (e) { if (e.code !== "EXISTS") throw e; }
      if (!await put(APP_DIR, a.file, b, "Anything you saved inside the old one, such as settings, will be lost.")) return say("");
      await open(APP_DIR); say(a.title + " is on your calculator, in the nternet-Link folder.", "good"); count("Upload: " + a.title);
    });
  }
  function drawApps() {
    $("apps").replaceChildren(...apps.map(a => {
      const b = el("button", { type: "button", className: "send", textContent: "Send", onclick: () => sendApp(a) }); b.dataset.calc = ""; b.setAttribute("aria-label", "Send " + a.title + " to the calculator");
      const d = el("a", { href: a.data ? "data:application/octet-stream;base64," + a.data : "apps/" + a.file, download: a.file, textContent: "Download" }); d.setAttribute("aria-label", "Download " + a.title + " as a .tns file");
      const by = /^https:\/\//.test(a.link || "") ? el("a", { href: a.link, textContent: a.author, rel: "noopener" }) : a.author;
      return el("li", {}, el("div", {}, el("strong", { textContent: a.title }), el("span", { className: "by" }, "by ", by), el("p", { textContent: a.blurb }), el("small", { className: a.solo ? "solo" : "", textContent: a.solo ? "Works on its own" : "Needs the nternet-Link module" })), el("span", { className: "acts" }, d, b));
    })); refresh();
  }

  addEventListener("DOMContentLoaded", async () => {
    draw();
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
    try { apps = window.APPS || await (await fetch("apps.json")).json(); } catch (e) { $("apps").textContent = "The app list did not load. Reload the page."; return; }
    drawApps();
  });
})();
