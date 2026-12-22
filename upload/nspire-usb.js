/*
  nspire-usb.js: talks to a TI-Nspire over USB from a web page (WebUSB). No install, no server.

  Copyright (C) 2026 nspired Hackers
  This is a JavaScript port of libnspire, Copyright (C) Daniel Tang and contributors
  (https://github.com/Vogtinator/libnspire), made for the same job as N-Link by Ben Schattinger
  (https://github.com/lights0123/n-link). Changes, 2026-12-22: rewritten from C and C++ to
  JavaScript, WebUSB in place of libusb, replies kept while waiting for an acknowledgement.

  This program is free software: you can redistribute it and/or modify it under the terms of the
  GNU General Public License as published by the Free Software Foundation, either version 3 of the
  License, or (at your option) any later version. It is distributed WITHOUT ANY WARRANTY. See the
  LICENSE file next to this one, or https://www.gnu.org/licenses/.
*/
(function (root) {
  "use strict";
  const VID = 0x0451, PID_CX = 0xe012, PID_CX2 = 0xe022;
  const FILES = 0x4060, INFO = 0x4020, SCREEN = 0x4024;
  const ME = 0xFE, ALL = 0xFF, CALC = 0x01, ACK = 0x80, STREAM = 4, HEAD = 12, MAXREAD = HEAD + 1472;

  class NspireError extends Error { constructor(code, text) { super(text || code); this.code = code; } }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const u16 = (b, o) => b[o] << 8 | b[o + 1];
  const u32 = (b, o) => (b[o] * 0x1000000) + (b[o + 1] << 16 | b[o + 2] << 8 | b[o + 3]);
  const u64 = (b, o) => u32(b, o) * 0x100000000 + u32(b, o + 4);
  const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
  const be16 = n => [n >> 8 & 255, n & 255], be32 = n => [n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255];
  const enc = new TextEncoder(), dec = new TextDecoder();
  /* A string ends in a zero and always takes at least nine bytes */
  const str = s => { const b = enc.encode(s), out = new Uint8Array(Math.max(b.length, 8) + 1); out.set(b); return out; };
  const cstr = (b, o) => { let e = o; while (e < b.length && b[e]) e++; if (e >= b.length) throw new NspireError("BAD_REPLY"); return [dec.decode(b.subarray(o, e)), e]; };

  /* Checksum of the outer CX II packets: ones' complement sum of 16 bit words */
  function sum16(b) {
    let acc = 0;
    for (let i = 0; i + 1 < b.length; i += 2) acc += u16(b, i);
    if (b.length & 1) acc += b[b.length - 1] << 8;
    while (acc >> 16) acc = (acc >> 16) + (acc & 0xFFFF);
    return acc;
  }
  /* Checksum of the data inside: CRC16, CCITT polynomial */
  function crc(b) {
    let c = 0;
    for (const x of b) {
      const t1 = x << 8 | c >> 8; c &= 255;
      const t2 = (((c & 15) << 4 ^ c) << 8) & 0xFFFF, t3 = t2 >> 5;
      c = (t3 >> 7 ^ t1 ^ t2 ^ t3) & 0xFFFF;
    }
    return c;
  }

  class Nspire {
    constructor(dev) {
      this.dev = dev; this.cx2 = dev.productId === PID_CX2;
      this.hostSid = 0x4003; this.devSid = 0x4003; this.seq = 1; this.outer = 0;
      this.ready = false; this.inbox = []; this.waiting = null; this.lock = Promise.resolve();
    }
    static get supported() { return !!(root.navigator && root.navigator.usb); }
    static ask() { return root.navigator.usb.requestDevice({ filters: [{ vendorId: VID, productId: PID_CX2 }, { vendorId: VID, productId: PID_CX }] }); }
    static async known() { return (await root.navigator.usb.getDevices()).filter(d => d.vendorId === VID && (d.productId === PID_CX || d.productId === PID_CX2)); }

    async open() {
      const d = this.dev;
      try {
        if (!d.opened) await d.open();
        await d.selectConfiguration(1);
        try { await d.reset(); } catch (e) { /* some systems do not allow it, the calculator copes */ }
        await d.claimInterface(0);
      } catch (e) {
        try { await d.close(); } catch (x) {}
        throw new NspireError(e.name === "SecurityError" ? "DRIVER" : "IN_USE", e.message);
      }
      const ends = d.configuration.interfaces[0].alternate.endpoints;
      this.epIn = ends.find(e => e.direction === "in").endpointNumber;
      this.epOut = ends.find(e => e.direction === "out").endpointNumber;
      if (!this.cx2) await this.recvPacket();            // it asks for an address first
      await this.sendPacket(this.packet([0x64, 0x01, 0xFF, 0x00]));
      this.hostSid = 0x8000;
    }
    async close() { try { await this.dev.close(); } catch (e) {} }

    /* ---- USB ---- */
    async usbOut(b) {
      let r; try { r = await this.dev.transferOut(this.epOut, b); } catch (e) { throw new NspireError("LOST", e.message); }
      if (r.status !== "ok" || r.bytesWritten !== b.length) throw new NspireError("LOST");
    }
    /* WebUSB reads have no time limit. A read that is late stays in place for the next call, so nothing is lost */
    async usbIn(len, ms) {
      if (!this.waiting) this.waiting = this.dev.transferIn(this.epIn, len).then(r => ({ r }), e => ({ e }));
      let timer;
      const got = await Promise.race([this.waiting, new Promise(r => { timer = setTimeout(r, ms, null); })]);
      clearTimeout(timer);
      if (!got) throw new NspireError("TIMEOUT");
      this.waiting = null;
      if (got.e || got.r.status !== "ok") throw new NspireError("LOST", got.e && got.e.message);
      const v = got.r.data; return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    }

    /* ---- CX II outer packets: misc, service, from, to, ?, wants ack, length, number, checksum ---- */
    async outerSend(service, reqAck, seq, body, misc = 0, unknown = 0) {
      const b = join([misc, service, ME, CALC, unknown, reqAck, ...be16(HEAD + body.length), ...be16(seq), 0, 0], body);
      b.set(be16(sum16(b) ^ 0xFFFF), 10);
      await this.usbOut(b);
    }
    nextOuter() { const n = this.outer; this.outer = (n + 1) & 0xFFFF; return n; }
    async outerRecv(ms) {
      let b = await this.usbIn(MAXREAD, ms);
      if (b.length < HEAD) return null;
      const len = u16(b, 6);
      if (len < HEAD || len > MAXREAD) return null;
      while (b.length < len) b = join(b, await this.usbIn(len - b.length, 1000));
      b = b.subarray(0, len);
      if (sum16(b) !== 0xFFFF) return null;
      const m = { misc: b[0], service: b[1], src: b[2], dest: b[3], unknown: b[4], reqAck: b[5], seq: u16(b, 8), body: b.slice(HEAD) };
      if (m.dest !== ME && m.dest !== ALL) return m;
      if (m.service & ACK) return m;
      if (m.reqAck & 1) {
        const a = new Uint8Array([m.misc, m.service | ACK, m.dest, m.src, m.unknown, m.reqAck & ~1, 0, HEAD, ...be16(m.seq), 0, 0]);
        a.set(be16(sum16(a) ^ 0xFFFF), 10); await this.usbOut(a);
      }
      if (m.service === 1 && m.body.length >= 65 && m.body[0] === 0) {          // wants an address
        // The first answer after a reconnect is sometimes ignored, so it goes out twice
        for (let i = 0; i < 2; i++) await this.outerSend(1, 0, this.nextOuter(), [0x80]);
      } else if (m.service === 2 && m.body.length >= 1 && m.body[0] === 0) {    // wants the time
        await this.outerSend(2, 0, this.nextOuter(), join([0x80], be32(Math.floor(Date.now() / 1000)), new Uint8Array(12)));
        this.ready = true;
      } else if (m.service === 8 && m.body.length === 1 && m.body[0] === 1) {
        await this.outerSend(8, 0, this.nextOuter(), [0x81, 0x03]);
      } else if (m.service === STREAM) this.inbox.push(m.body);
      return m;
    }
    async handshake() {
      const until = Date.now() + (this.handshakeMs || 12000);
      while (!this.ready) {
        const left = until - Date.now();
        if (left <= 0) throw new NspireError("NO_ANSWER");
        try { await this.outerRecv(left); } catch (e) { if (e.code === "TIMEOUT") throw new NspireError("NO_ANSWER"); throw e; }
      }
    }

    /* ---- Inner packets, shared by every model ---- */
    packet(data, over = {}) { return { srcAddr: 0x6400, dstAddr: 0x6401, srcSid: this.hostSid, dstSid: this.devSid, seq: this.cx2 ? 0 : this.seq, ack: 0, data: Uint8Array.from(data), ...over }; }
    async sendPacket(p) {
      const big = p.data.length > 254;
      const body = big ? join(be32(p.data.length), p.data) : p.data;
      const b = join([0x54, 0xFD, ...be16(p.srcAddr), ...be16(p.srcSid), ...be16(p.dstAddr), ...be16(p.dstSid), ...be16(crc(body)), big ? 255 : p.data.length, p.ack, p.seq, 0], body);
      let s = 0; for (let i = 0; i < 15; i++) s += b[i]; b[15] = s & 255;
      if (!this.cx2) return this.usbOut(b);
      if (!this.ready) await this.handshake();
      const seq = this.nextOuter();
      await this.outerSend(STREAM, 1, seq, b);
      for (let i = 0; i < 10; i++) {
        const m = await this.outerRecv(10000);
        if (m && m.dest === ME && m.service === (STREAM | ACK) && m.seq === seq) return;
      }
      throw new NspireError("BUSY");
    }
    async recvPacket() {
      let b;
      if (this.cx2) {
        if (!this.ready) await this.handshake();
        for (let i = 0; i < 10 && !this.inbox.length; i++) await this.outerRecv(20000);
        b = this.inbox.shift();
        if (!b) throw new NspireError("BAD_REPLY");
      } else b = await this.usbIn(1460, 10000);
      if (b.length < 16) throw new NspireError("BAD_REPLY");
      let s = 0; for (let i = 0; i < 15; i++) s += b[i];
      const n = b[12] === 255 ? u32(b, 16) + 4 : b[12], body = b.subarray(16, 16 + n);
      if (u16(b, 0) !== 0x54FD || b[15] !== (s & 255) || body.length !== n || crc(body) !== u16(b, 10)) throw new NspireError("BAD_REPLY");
      return { srcAddr: u16(b, 2), srcSid: u16(b, 4), dstAddr: u16(b, 6), dstSid: u16(b, 8), ack: b[13], seq: b[14], data: (b[12] === 255 ? body.subarray(4) : body).slice() };
    }
    answer(p, no) { return this.sendPacket(this.packet(be16(p.dstSid), { srcSid: no ? 0xD3 : p.seq ? 0xFF : 0xFE, dstSid: p.srcSid, seq: p.seq, ack: 0x0A })); }
    async write(data, over) {
      await this.sendPacket(this.packet(data, over));
      if (this.cx2) return;
      for (;;) {
        const p = await this.recvPacket();
        const mine = p.dstSid === this.hostSid || (over && p.ack === 0x0A && p.dstSid === over.srcSid);
        if (!mine) { await this.answer(p, p.dstSid !== 0x40DE); continue; }
        if (p.srcSid === 0xFF || p.srcSid === 0xFE) { this.seq = this.seq % 255 + 1; return; }
        if (p.srcSid === 0xD3) throw new NspireError("BUSY");
      }
    }
    async read() {
      for (;;) {
        const p = await this.recvPacket();
        if (p.dstSid === this.hostSid) { if (!this.cx2) await this.answer(p); return p.data; }
        await this.answer(p, p.dstSid !== 0x40DE);
      }
    }
    /* One conversation at a time: connect to a service, do the work, always hang up */
    service(sid, work) {
      const run = async () => {
        this.devSid = sid;
        try { return await work(); }
        finally {
          try { await this.write(be16(this.hostSid), { srcSid: 0x40DE }); } catch (e) {}
          this.hostSid = this.hostSid >= 0xFFFE ? 0x8000 : this.hostSid + 1;
        }
      };
      const next = this.lock.then(run, run); this.lock = next.catch(() => {}); return next;
    }
    get chunk() { return (this.cx2 ? 1440 : 254) - 1; }

    /* ---- What the page uses ---- */
    info() {
      return this.service(INFO, async () => {
        await this.write([1]); const b = (await this.read()).subarray(1);
        const v = o => b[o] + "." + b[o + 1] + "." + (b[o + 2] << 8 | b[o + 3]);
        const out = { free: u64(b, 0), total: u64(b, 8), battery: b[32], charging: !!b[34], os: v(36), hw: b[64], runlevel: u16(b, 52) };
        await this.write([2]); out.name = cstr(await this.read(), 1)[0];
        await this.write([3]); out.ext = cstr(await this.read(), 1)[0];
        return out;
      });
    }
    list(path) {
      return this.service(FILES, async () => {
        await this.write(join([0x0D], str(path), [0]));
        const r = await this.read();
        if (r[1] === 0x0A) throw new NspireError("NOT_FOUND"); if (r[1] === 0x0F) throw new NspireError("REFUSED");
        const items = [];
        for (;;) {
          await this.write([0x0E]);
          const b = await this.read(); if (b[0] === 0xFF) break;
          const [name, end] = cstr(b, 3); let o = 3 + Math.max(end - 3, 8) + 1;
          items.push({ name, size: u32(b, o), date: u32(b, o + 4), dir: !!b[o + 8] });
        }
        await this.write([0x0F]); await this.read();
        return items;
      });
    }
    send(path, data, onProgress = () => {}) {
      return this.service(FILES, async () => {
        await this.write(join([0x03, 0x01], str(path), be32(data.length)));
        if ((await this.read())[0] !== 0x04) throw new NspireError("REFUSED");
        for (let o = 0; o < data.length; o += this.chunk) {
          await this.write(join([0x05], data.subarray(o, o + this.chunk)));
          onProgress(Math.min(o + this.chunk, data.length), data.length);
        }
        this.good(await this.read(), "REFUSED");
      });
    }
    receive(path, onProgress = () => {}) {
      return this.service(FILES, async () => {
        await this.write(join([0x07, 0x01], str(path)));
        const r = await this.read(); if (u16(r, 0) !== 0x0301) throw new NspireError("NOT_FOUND");
        const total = u32(r, 11), out = new Uint8Array(total); let o = 0;
        await this.write([0x04]);
        while (o < total) { const b = await this.read(); if (b.length < 2) throw new NspireError("BAD_REPLY"); out.set(b.subarray(1, 1 + total - o), o); o += b.length - 1; onProgress(Math.min(o, total), total); }
        await this.write([0xFF, 0x00]);
        return out;
      });
    }
    good(r, code) { if (u16(r, 0) !== 0xFF00) throw new NspireError(code); }
    order(bytes, code) { return this.service(FILES, async () => { await this.write(bytes); this.good(await this.read(), code); }); }
    mkdir(path) { return this.order(join([0x0A, 0x03], str(path)), "EXISTS"); }
    rmdir(path) { return this.order(join([0x0B, 0x03], str(path)), "NOT_FOUND"); }
    remove(path) { return this.order(join([0x09, 0x01], str(path), [0]), "NOT_FOUND"); }
    move(from, to) { return this.order(join([0x21, 0x01], str(from), str(to), [0]), "REFUSED"); }
  }
  root.Nspire = Nspire; root.NspireError = NspireError;
  if (typeof module !== "undefined") module.exports = { Nspire, NspireError, crc, sum16 };
})(typeof window !== "undefined" ? window : globalThis);
