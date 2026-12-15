// The sync hub. Your brain lives on your PC; your phone (and any other device you link) connects
// to it over your Wi-Fi, or from anywhere through Tailscale, and stays in step with it live:
// whatever changes on one shows up on the others within a moment.
//
//   ws://<pc>:47821/link   the encrypted link (see linkcrypto.js), one per connected device
//   GET /nexus             public greeting: the PC's name and public key (for linking by address)
//   GET /app/<ticket>      the phone app's latest APK, for in-app updates
//   UDP 47821              "NEXUS?" → so the phone can find the PC on the same Wi-Fi
//
// Devices sign in once (QR code, or email + password) and then use a device token, stored only
// as a hash here. Signing a device out on the PC cuts it off at once.
'use strict';

const http = require('http');
const dgram = require('dgram');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const L = require('./linkcrypto');
const { SyncIndex } = require('./syncindex');

const BATCH_ITEMS = 400;
const BATCH_BYTES = 1.5e6;
const PAIR_MS = 10 * 60 * 1000;
const TICKET_MS = 15 * 60 * 1000;
const MAX_SESSIONS = 24;
// read-only calls; everything else may change the brain, so the PC rescans before answering
const READS = new Set(['chat:messages', 'image:get', 'app:latest', 'app:ticket', 'action:resolveShow', 'hub:info']);

const sha256hex = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const TAILSCALE = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./;
const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
// adapters a phone can't reach this PC through (VMs, other VPNs, Bluetooth…)
const VIRTUAL = /vEthernet|VirtualBox|VMware|Hyper-V|WSL|vboxnet|docker|ZeroTier|Npcap|Bluetooth|Radmin|Hamachi|VPN|TAP-|OpenVPN|Wintun|NordLynx|Proton|Mullvad|Loopback/i;

/** This PC's IPv4 addresses: home network first, then Tailscale, then anything else. */
function localAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if ((a.family !== 'IPv4' && a.family !== 4) || a.internal || a.address.startsWith('169.254.')) continue;
      const kind = TAILSCALE.test(a.address) || /tailscale/i.test(name) ? 'tailscale'
        : VIRTUAL.test(name) ? 'virtual' : PRIVATE.test(a.address) ? 'lan' : 'other';
      out.push({ ip: a.address, name, kind });
    }
  }
  const rank = { lan: 0, tailscale: 1, other: 2, virtual: 3 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind]);
}

class Hub {
  /**
   * opts:
   *   keys       { priv: CryptoKey, pub: base64url }      this PC's link key
   *   account()  → { name, email, hubId, pcName }         public account details
   *   pwKey()    → stored password key, or null            for email + password sign-in
   *   devices    { list(), get(id), add(dev), touch(id, patch), remove(id) }
   *   collect()  → iterable of [key, doc, sig?]            the brain as sync entries
   *   loadDoc(k) → doc for keys not kept in memory (a chat's messages)
   *   rpc(device, method, args, session) → result         a device's request, run by the app
   *   indexFile, releaseDir, onChange(what), log
   */
  constructor(opts) {
    this.o = opts;
    this.keys = opts.keys;
    this.log = opts.log || ((...a) => console.log('[hub]', ...a));
    this.index = new SyncIndex(opts.indexFile);
    this.sessions = new Set();
    this.codes = new Map();   // pairing code -> expires
    this.tickets = new Map(); // download ticket -> { until, deviceId }
    this.fails = new Map();   // ip -> { n, until }
    this.scanned = false;
    this.port = null;
    this.seq = 0;
  }

  // ---------------------------------------------------------------- lifecycle
  async start({ port = L.DEFAULT_PORT, host = '0.0.0.0', tries = 8, discovery = true } = {}) {
    this.host = host;
    this.server = http.createServer((req, res) => this._http(req, res));
    this.wss = new WebSocketServer({ server: this.server, path: '/link', maxPayload: 96 * 1024 * 1024, perMessageDeflate: false });
    this.wss.on('connection', (ws, req) => this._connect(ws, req));
    let lastErr;
    for (let p = port; p < port + tries; p++) {
      try {
        await new Promise((resolve, reject) => {
          const onErr = (e) => { this.server.off('listening', onOk); reject(e); };
          const onOk = () => { this.server.off('error', onErr); resolve(); };
          this.server.once('error', onErr);
          this.server.once('listening', onOk);
          this.server.listen(p, host);
        });
        this.port = p;
        break;
      } catch (err) { lastErr = err; if (err.code !== 'EADDRINUSE') break; }
    }
    if (!this.port) throw lastErr || new Error('Could not open a port for sync.');
    this.server.on('error', (e) => this.log('server error:', e.message));
    if (discovery) this._startDiscovery();
    this.pingTimer = setInterval(() => this._heartbeat(), 25000);
    this.scanTimerP = setInterval(() => { if (this._authedCount()) this.scanNow(); }, 4000);
    this.saveTimer = setInterval(() => { try { this.index.save(); } catch {} }, 15000);
    return this.port;
  }

  stop() {
    clearInterval(this.pingTimer);
    clearInterval(this.scanTimerP);
    clearInterval(this.saveTimer);
    clearTimeout(this.scanTimer);
    for (const s of this.sessions) { try { s.ws.close(1001, 'PC going offline'); } catch {} }
    this.sessions.clear();
    try { this.udp?.close(); } catch {}
    try { this.wss?.close(); } catch {}
    try { this.server?.close(); } catch {}
    try { this.index.save(); } catch {}
    this.port = null;
  }

  addresses() { return localAddresses(); }
  linkAddrs() { return localAddresses().filter((a) => a.kind !== 'virtual').map((a) => a.ip).slice(0, 6); }

  info() {
    const acc = this.o.account();
    return { id: acc.hubId, name: acc.pcName, v: L.PROTOCOL, port: this.port, addrs: this.linkAddrs() };
  }

  // ---------------------------------------------------------------- linking a new device
  /** A one-time code for the QR (valid 10 minutes). */
  newPairCode() {
    const now = Date.now();
    for (const [c, until] of this.codes) if (until < now) this.codes.delete(c);
    while (this.codes.size >= 3) this.codes.delete(this.codes.keys().next().value);
    const code = L.randomB64u(16);
    this.codes.set(code, now + PAIR_MS);
    return { code, expiresAt: now + PAIR_MS };
  }

  pairUrl(code) {
    return L.makeLinkUrl({ name: this.o.account().pcName, pub: this.keys.pub, addrs: this.linkAddrs(), port: this.port, code });
  }

  _newDevice(info = {}, how) {
    const token = L.randomB64u(32);
    const model = String(info.model || '').slice(0, 60);
    const dev = {
      id: `dev_${L.randomB64u(9)}`,
      name: String(info.name || model || 'Phone').slice(0, 60),
      model, platform: String(info.platform || '').slice(0, 20),
      appVersion: String(info.appVersion || '').slice(0, 20), appBuild: Number(info.appBuild) || 0,
      tokenHash: sha256hex(token), createdAt: Date.now(), lastSeenAt: Date.now(), how,
    };
    this.o.devices.add(dev);
    return { dev, token };
  }

  /** Sign a device out: it's cut off now and its token stops working. */
  revoke(id) {
    this.o.devices.remove(id);
    for (const s of this.sessions) {
      if (s.dev?.id === id) this._send(s, { t: 'denied', why: 'signed-out' }).then(() => { try { s.ws.close(4003, 'signed out'); } catch {} });
    }
    this.o.onChange?.('devices');
  }

  online() {
    const ids = new Set();
    for (const s of this.sessions) if (s.dev) ids.add(s.dev.id);
    return ids;
  }

  // ---------------------------------------------------------------- sync
  scheduleScan(ms = 150) {
    if (this.scanTimer) return;
    this.scanTimer = setTimeout(() => { this.scanTimer = null; this.scanNow(); }, ms);
  }

  scanNow() {
    clearTimeout(this.scanTimer);
    this.scanTimer = null;
    let changed = [];
    try { changed = this.index.scan(this.o.collect()); } catch (err) { this.log('scan failed:', err.message); return []; }
    this.scanned = true;
    if (changed.length) this._pushLive();
    return changed;
  }

  _batch(since) {
    const list = this.index.since(since);
    const items = [];
    let bytes = 0;
    let rev = since;
    let i = 0;
    for (; i < list.length; i++) {
      const [k, v] = list[i];
      let item;
      if (v.d) item = { k, del: 1 };
      else {
        let doc = this.index.docs.get(k);
        if (doc == null) { try { doc = this.o.loadDoc(k); } catch { doc = null; } }
        if (doc == null) { rev = v.r; continue; }
        item = { k, d: doc };
      }
      const size = JSON.stringify(item).length;
      if (items.length && (items.length >= BATCH_ITEMS || bytes + size > BATCH_BYTES)) break;
      items.push(item);
      bytes += size;
      rev = v.r;
    }
    const more = i < list.length;
    return { items, rev: more ? rev : Math.max(rev, this.index.rev), more, left: list.length - i };
  }

  _pushLive() {
    for (const s of this.sessions) {
      if (!s.dev || !s.caughtUp) continue;
      const b = this._batch(s.rev);
      s.rev = b.rev;
      if (!b.items.length) continue;
      s.caughtUp = !b.more;
      this._send(s, { t: 'changes', epoch: this.index.epoch, items: b.items, rev: b.rev, more: b.more, live: 1 });
    }
  }

  /** Tell every connected device something happened (a reply streaming in, a distill finishing…). */
  event(ch, data) {
    for (const s of this.sessions) if (s.dev) this._send(s, { t: 'ev', ch, d: data });
  }

  // ---------------------------------------------------------------- connections
  _authedCount() { let n = 0; for (const s of this.sessions) if (s.dev) n++; return n; }

  _connect(ws, req) {
    const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    if (this.sessions.size >= MAX_SESSIONS) { ws.close(1013, 'busy'); return; }
    const s = { n: ++this.seq, ws, ip, key: null, th: null, dev: null, rev: 0, caughtUp: false, alive: true, recv: Promise.resolve(), out: Promise.resolve() };
    this.sessions.add(s);
    s.authTimer = setTimeout(() => { if (!s.dev) { try { ws.close(4001, 'timeout'); } catch {} } }, 45000);
    ws.on('pong', () => { s.alive = true; });
    ws.on('message', (data, isBinary) => {
      s.recv = s.recv.then(() => this._frame(s, data, isBinary)).catch((err) => {
        this.log(`link ${s.n} (${ip}):`, err.message);
        try { ws.close(4002, 'bad frame'); } catch {}
      });
    });
    ws.on('close', () => {
      clearTimeout(s.authTimer);
      this.sessions.delete(s);
      if (s.dev) { this.o.devices.touch(s.dev.id, { lastSeenAt: Date.now() }); this.o.onChange?.('devices'); }
    });
    ws.on('error', () => {});
  }

  _heartbeat() {
    for (const s of this.sessions) {
      if (!s.alive) { try { s.ws.terminate(); } catch {} continue; }
      s.alive = false;
      try { s.ws.ping(); } catch {}
    }
    for (const [t, v] of this.tickets) if (v.until < Date.now()) this.tickets.delete(t);
  }

  _send(s, obj) {
    s.out = s.out.then(async () => {
      if (s.ws.readyState !== 1) return;
      const frame = await L.seal(s.key, obj);
      if (s.ws.readyState === 1) s.ws.send(frame);
    }).catch((err) => this.log('send failed:', err.message));
    return s.out;
  }

  _limited(ip) {
    const f = this.fails.get(ip);
    return f && f.until > Date.now() && f.n >= 5;
  }
  _failed(ip) {
    const f = this.fails.get(ip) || { n: 0, until: 0 };
    f.n = f.until > Date.now() ? f.n + 1 : 1;
    f.until = Date.now() + Math.min(15 * 60 * 1000, 60000 * Math.max(1, f.n - 4));
    this.fails.set(ip, f);
  }

  async _frame(s, data, isBinary) {
    // 1. greeting (plain JSON), then everything is sealed
    if (!s.key) {
      if (isBinary) throw new Error('expected hello');
      const acc = await L.hubAccept(this.keys.priv, this.keys.pub, JSON.parse(String(data)));
      s.key = acc.key;
      s.th = acc.th;
      s.ws.send(JSON.stringify(acc.frame));
      this._send(s, { t: 'hi', hub: this.info() });
      return;
    }
    if (!isBinary) throw new Error('expected a sealed frame');
    const m = await L.open(s.key, data);
    if (!m || typeof m.t !== 'string') throw new Error('bad message');

    if (m.t === 'ping') return this._send(s, { t: 'pong', at: Date.now() });

    // 2. signing in
    if (!s.dev) {
      if (m.t === 'auth') {
        const dev = this.o.devices.get(String(m.deviceId || ''));
        if (!dev || !L.sameString(dev.tokenHash, sha256hex(m.token || ''))) {
          this._failed(s.ip);
          await this._send(s, { t: 'denied', why: dev ? 'bad-token' : 'signed-out' });
          s.ws.close(4003, 'denied');
          return;
        }
        return this._ready(s, dev, m.info);
      }
      if (m.t === 'pair') {
        const until = this.codes.get(String(m.code || ''));
        if (!until || until < Date.now()) {
          this._failed(s.ip);
          await this._send(s, { t: 'denied', why: 'code-expired' });
          return;
        }
        this.codes.delete(String(m.code));
        const { dev, token } = this._newDevice(m.info, 'qr');
        await this._send(s, { t: 'welcome', deviceId: dev.id, token });
        this.o.onChange?.('paired', dev);
        return this._ready(s, dev, null);
      }
      if (m.t === 'login-start') {
        const acc = this.o.account();
        const real = acc.email && L.normalizeEmail(m.email) === acc.email;
        // an unknown email still gets a (made-up, stable) salt, so this can't be used to test emails
        const salt = real ? acc.pwSalt : crypto.createHmac('sha256', acc.hubId || 'nexus').update(L.normalizeEmail(m.email)).digest('base64url').slice(0, 22);
        return this._send(s, { t: 'salt', salt, iters: real ? acc.pwIters : L.PW_ITERS });
      }
      if (m.t === 'login') {
        if (this._limited(s.ip)) return this._send(s, { t: 'denied', why: 'slow-down' });
        const acc = this.o.account();
        const key = this.o.pwKey();
        const want = key && L.normalizeEmail(m.email) === acc.email ? await L.loginProof(key, s.th) : null;
        if (!want || !L.sameString(want, String(m.proof || ''))) {
          this._failed(s.ip);
          return this._send(s, { t: 'denied', why: 'wrong-password' });
        }
        this.fails.delete(s.ip);
        const { dev, token } = this._newDevice(m.info, 'password');
        await this._send(s, { t: 'welcome', deviceId: dev.id, token });
        this.o.onChange?.('paired', dev);
        return this._ready(s, dev, null);
      }
      throw new Error(`not signed in (${m.t})`);
    }

    // 3. signed in
    if (m.t === 'sync') return this._sync(s, m);
    if (m.t === 'rpc') {
      const { id, m: method } = m;
      const args = m.a && typeof m.a === 'object' ? m.a : {};
      Promise.resolve()
        .then(() => this.o.rpc(s.dev, String(method || ''), args, s))
        .then(async (r) => {
          if (!READS.has(method)) this.scanNow(); // the change reaches every device before this answer
          await this._send(s, { t: 'res', id, ok: true, r: r === undefined ? null : r, rev: this.index.rev });
        }, (err) => this._send(s, { t: 'res', id, ok: false, e: String(err?.message || err).slice(0, 400) }));
      return;
    }
    if (m.t === 'bye') { try { s.ws.close(1000); } catch {} }
  }

  _ready(s, dev, info) {
    s.dev = dev;
    clearTimeout(s.authTimer);
    const patch = { lastSeenAt: Date.now(), lastIp: s.ip };
    if (info && typeof info === 'object') {
      if (info.appVersion) patch.appVersion = String(info.appVersion).slice(0, 20);
      if (info.appBuild) patch.appBuild = Number(info.appBuild) || 0;
      if (info.model) patch.model = String(info.model).slice(0, 60);
    }
    this.o.devices.touch(dev.id, patch);
    if (!this.scanned) this.scanNow();
    const acc = this.o.account();
    this._send(s, {
      t: 'ready', device: { id: dev.id, name: dev.name }, account: { name: acc.name, email: acc.email },
      hub: this.info(), epoch: this.index.epoch, rev: this.index.rev, app: this.releaseInfo(),
    });
    this.o.onChange?.('devices');
  }

  _sync(s, m) {
    if (!this.scanned) this.scanNow();
    let since = Math.max(0, Number(m.since) || 0);
    let reset = false;
    if (m.epoch !== this.index.epoch || since > this.index.rev || this.index.tooOld(since)) {
      reset = !!m.epoch || since > 0;
      since = 0;
    }
    const b = this._batch(since);
    s.rev = b.rev;
    s.caughtUp = !b.more;
    return this._send(s, { t: 'changes', epoch: this.index.epoch, reset: reset ? 1 : 0, items: b.items, rev: b.rev, more: b.more, left: b.left });
  }

  // ---------------------------------------------------------------- app updates
  releaseInfo() {
    const dir = this.o.releaseDir;
    if (!dir) return null;
    try {
      const file = path.join(dir, 'latest.json');
      const st = fs.statSync(file);
      if (!this.rel || this.rel.mtime !== st.mtimeMs) {
        const j = JSON.parse(fs.readFileSync(file, 'utf8'));
        const apk = path.join(dir, path.basename(String(j.file || 'Nexus.apk')));
        const size = fs.statSync(apk).size;
        this.rel = { mtime: st.mtimeMs, info: { versionName: j.versionName, versionCode: j.versionCode, size, sha256: j.sha256, notes: j.notes || [], builtAt: j.builtAt || null }, apk };
      }
      return this.rel.info;
    } catch { return null; }
  }

  newTicket(deviceId) {
    const t = L.randomB64u(18);
    this.tickets.set(t, { until: Date.now() + TICKET_MS, deviceId });
    return t;
  }

  // ---------------------------------------------------------------- http + discovery
  _http(req, res) {
    let url;
    try { url = new URL(req.url, 'http://hub'); } catch { res.writeHead(400).end(); return; }
    const cors = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
    if (req.method === 'GET' && url.pathname === '/nexus') {
      const acc = this.o.account();
      res.writeHead(200, { ...cors, 'content-type': 'application/json' });
      res.end(JSON.stringify({ nexus: 1, v: L.PROTOCOL, id: acc.hubId, name: acc.pcName, k: this.keys.pub, port: this.port }));
      return;
    }
    const m = url.pathname.match(/^\/app\/([A-Za-z0-9_-]{20,40})(?:\/[\w.-]*)?$/);
    if (req.method === 'GET' && m) {
      const t = this.tickets.get(m[1]);
      const info = this.releaseInfo();
      if (!t || t.until < Date.now() || !info || !this.rel?.apk) { res.writeHead(404, cors).end(); return; }
      res.writeHead(200, { ...cors, 'content-type': 'application/vnd.android.package-archive', 'content-length': info.size });
      fs.createReadStream(this.rel.apk).on('error', () => res.destroy()).pipe(res);
      return;
    }
    res.writeHead(404, cors).end();
  }

  _startDiscovery() {
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('error', (e) => { this.log('discovery off:', e.message); try { sock.close(); } catch {} this.udp = null; });
      sock.on('message', (msg, r) => {
        if (!String(msg).startsWith('NEXUS?')) return;
        const acc = this.o.account();
        const reply = Buffer.from(JSON.stringify({ nexus: 1, id: acc.hubId, n: acc.pcName, p: this.port, k: this.keys.pub }));
        sock.send(reply, r.port, r.address, () => {});
      });
      sock.bind(L.DEFAULT_PORT, this.host);
      this.udp = sock;
    } catch (err) { this.log('discovery off:', err.message); }
  }
}

module.exports = { Hub, localAddresses };
