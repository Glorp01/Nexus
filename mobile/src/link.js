// The phone's end of the link to your PC (the PC end is src/hub.js). It finds whichever of the
// PC's addresses answers first (Wi-Fi, then Tailscale), checks it really is your PC (only your PC
// can complete the handshake for the key the phone pinned when linking), signs in, and then keeps
// the connection alive, reconnecting on its own when the network comes back.
import * as L from '../../src/linkcrypto.js';

const CONNECT_MS = 4500;
const PING_MS = 20000;
const PONG_MS = 12000;

const wsUrl = (addr, port) => `ws://${addr.includes(':') && !addr.startsWith('[') ? `[${addr}]` : addr}:${port}/link`;

export class Link {
  /**
   * hub:   { pub, addrs, port, name }   the PC (from the QR code or a password sign-in)
   * creds: () => { deviceId, token } | null
   * info:  () => { name, model, platform, appVersion, appBuild }
   */
  constructor({ hub, creds, info, log }) {
    this.hub = { ...hub, addrs: [...(hub.addrs || [])] };
    this.creds = creds || (() => null);
    this.info = info || (() => ({}));
    this.log = log || (() => {});
    this.state = 'offline';
    this.ws = null;
    this.key = null;
    this.seq = 0;
    this.pending = new Map();
    this.waiters = new Set();
    this.handlers = {};
    this.out = Promise.resolve();
    this.backoff = 1000;
    this.wanted = false;
    this.lastGood = hub.lastGood || null;
  }

  on(type, fn) { (this.handlers[type] ||= new Set()).add(fn); return () => this.handlers[type].delete(fn); }
  emit(type, data) { for (const fn of this.handlers[type] || []) { try { fn(data); } catch (err) { console.error(err); } } }
  setState(state, extra = {}) { this.state = state; this.emit('state', { state, ...extra }); }
  get online() { return this.state === 'online'; }

  // ---------------------------------------------------------------- connecting
  /** One try at one address: resolves once the PC has proved who it is. */
  _open(addr) {
    return new Promise((resolve, reject) => {
      let ws;
      try { ws = new WebSocket(wsUrl(addr, this.hub.port)); } catch (err) { reject(err); return; }
      ws.binaryType = 'arraybuffer';
      let st = null, key = null, th = null, done = false;
      let chain = Promise.resolve();
      const fail = (err) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { ws.close(); } catch {}
        reject(err instanceof Error ? err : new Error(String(err)));
      };
      const timer = setTimeout(() => fail(new Error('timeout')), CONNECT_MS);
      ws.onopen = () => {
        chain = chain.then(async () => {
          const h = await L.clientHello();
          st = h.st;
          ws.send(JSON.stringify(h.frame));
        }).catch(fail);
      };
      ws.onerror = () => fail(new Error('unreachable'));
      ws.onclose = () => fail(new Error('closed'));
      ws.onmessage = (ev) => {
        chain = chain.then(async () => {
          if (done) return;
          if (!key) {
            if (typeof ev.data !== 'string') throw new Error('unexpected reply');
            ({ key, th } = await L.clientFinish(st, this.hub.pub, JSON.parse(ev.data)));
            return;
          }
          // the first sealed frame only opens with the right key: a stranger can't fake this
          let m;
          try { m = await L.open(key, ev.data); } catch { throw new Error('wrong-key'); }
          if (m.t !== 'hi') throw new Error('unexpected reply');
          done = true;
          clearTimeout(timer);
          ws.onmessage = ws.onclose = ws.onerror = null;
          resolve({ ws, key, th, hi: m, addr });
        }).catch(fail);
      };
    });
  }

  /** Connect to the PC. `how` is how to sign in: { t: 'auth' } (default), pair or login. */
  async connect(how = null) {
    this.wanted = true;
    clearTimeout(this.retryTimer);
    if (this.state === 'connecting' || (this.state === 'online' && !how)) return this.state === 'online';
    this.setState('connecting');
    const addrs = [...new Set([this.lastGood, ...this.hub.addrs].filter(Boolean))];
    const tries = addrs.map((a) => this._open(a));
    let c;
    try { c = await Promise.any(tries); } catch (agg) {
      // something answered but couldn't prove it's the PC this phone linked to (its account was remade)
      const wrongKey = (agg.errors || []).some((e) => e?.message === 'wrong-key');
      this.setState('offline', { reason: wrongKey ? 'wrong-key' : 'unreachable' });
      this._retry();
      return false;
    }
    for (const t of tries) t.then((x) => { if (x !== c) { try { x.ws.close(); } catch {} } }, () => {});
    this.lastGood = c.addr;
    this._attach(c);
    try {
      const r = await this._signIn(how);
      this.backoff = 1000;
      return r;
    } catch (err) {
      this.log('sign-in failed:', err.message);
      // refused (signed out, wrong password): stop. A timeout on a bad network: keep trying.
      this.close(!err.why && !how);
      throw err;
    }
  }

  _attach(c) {
    this.ws = c.ws;
    this.key = c.key;
    this.th = c.th;
    this.hubHi = c.hi.hub;
    this.out = Promise.resolve();
    let chain = Promise.resolve();
    c.ws.onmessage = (ev) => { chain = chain.then(() => this._recv(ev.data)).catch((err) => this._drop(err)); };
    c.ws.onclose = () => this._closed();
    c.ws.onerror = () => {};
    this.lastPong = Date.now();
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => this._ping(), PING_MS);
  }

  async _signIn(how) {
    const info = this.info();
    if (how?.t === 'pair') {
      this.send({ t: 'pair', code: how.code, info });
      const m = await this._wait((x) => x.t === 'welcome' || x.t === 'denied', 15000);
      if (m.t === 'denied') throw Object.assign(new Error(m.why), { why: m.why });
      this.emit('welcome', m);
    } else if (how?.t === 'login') {
      this.send({ t: 'login-start', email: how.email });
      const salt = await this._wait((x) => x.t === 'salt' || x.t === 'denied', 15000);
      if (salt.t === 'denied') throw Object.assign(new Error(salt.why), { why: salt.why });
      const key = await L.passwordKey(how.password, salt.salt, salt.iters);
      this.send({ t: 'login', email: how.email, proof: await L.loginProof(key, this.th), info });
      const m = await this._wait((x) => x.t === 'welcome' || x.t === 'denied', 20000);
      if (m.t === 'denied') throw Object.assign(new Error(m.why), { why: m.why });
      this.emit('welcome', m);
    } else {
      const cr = this.creds();
      if (!cr) throw Object.assign(new Error('not linked'), { why: 'not-linked' });
      this.send({ t: 'auth', deviceId: cr.deviceId, token: cr.token, info });
    }
    const ready = await this._wait((x) => x.t === 'ready' || x.t === 'denied', 20000);
    if (ready.t === 'denied') {
      this.wanted = false;
      this.emit('denied', ready);
      throw Object.assign(new Error(ready.why), { why: ready.why });
    }
    if (Array.isArray(ready.hub?.addrs) && ready.hub.addrs.length) {
      // the PC's addresses can change (a new Wi-Fi, Tailscale switched on); keep them all, newest first
      this.hub.addrs = [...new Set([...ready.hub.addrs, ...this.hub.addrs])].slice(0, 8);
      if (ready.hub.port) this.hub.port = ready.hub.port;
    }
    this.setState('online', { addr: this.lastGood });
    this.emit('ready', ready);
    return true;
  }

  _wait(test, ms) {
    return new Promise((resolve, reject) => {
      const w = { test, resolve, reject };
      w.timer = setTimeout(() => { this.waiters.delete(w); reject(new Error('timeout')); }, ms);
      this.waiters.add(w);
    });
  }

  // ---------------------------------------------------------------- traffic
  send(obj) {
    const p = this.out.catch(() => {}).then(async () => {
      if (!this.ws || this.ws.readyState !== 1) throw new Error('offline');
      this.ws.send(await L.seal(this.key, obj));
    });
    p.catch(() => {}); // callers that don't wait on a send don't need to handle it failing
    this.out = p;
    return p;
  }

  async _recv(data) {
    if (typeof data === 'string') throw new Error('unsealed frame');
    const m = await L.open(this.key, data);
    if (m.t === 'res') {
      const p = this.pending.get(m.id);
      if (p) { this.pending.delete(m.id); clearTimeout(p.timer); if (m.ok) p.resolve({ r: m.r, rev: m.rev }); else p.reject(new Error(m.e || 'failed')); }
      return;
    }
    if (m.t === 'pong') { this.lastPong = Date.now(); return; }
    for (const w of [...this.waiters]) if (w.test(m)) { this.waiters.delete(w); clearTimeout(w.timer); w.resolve(m); return; }
    if (m.t === 'changes') return this.emit('changes', m);
    if (m.t === 'ev') return this.emit('ev', m);
    if (m.t === 'denied') { this.wanted = false; this.emit('denied', m); }
  }

  /** Ask the PC to do something; resolves with { r, rev } (rev: the change number it caused). */
  call(method, args = {}, { timeout = 60000 } = {}) {
    if (!this.online) return Promise.reject(new Error('offline'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('timeout')); }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ t: 'rpc', id, m: method, a: args }).catch((err) => { clearTimeout(timer); this.pending.delete(id); reject(err); });
    });
  }
  async rpc(method, args, opts) { return (await this.call(method, args, opts)).r; }

  sync(since, epoch) { return this.send({ t: 'sync', since, epoch }); }

  _ping() {
    if (!this.ws || this.ws.readyState !== 1) return;
    if (Date.now() - this.lastPong > PING_MS + PONG_MS) { this._drop(new Error('no answer')); return; }
    this.send({ t: 'ping' }).catch(() => {});
  }

  // ---------------------------------------------------------------- dropping and coming back
  _drop(err) {
    this.log('link dropped:', err?.message || err);
    try { this.ws?.close(); } catch {}
    this._closed();
  }

  _closed() {
    if (!this.ws) return;
    clearInterval(this.pingTimer);
    this.ws = null;
    this.key = null;
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('offline')); }
    this.pending.clear();
    for (const w of this.waiters) { clearTimeout(w.timer); w.reject(new Error('offline')); }
    this.waiters.clear();
    if (this.state !== 'offline') this.setState('offline', { reason: 'lost' });
    this._retry();
  }

  _retry() {
    if (!this.wanted) return;
    clearTimeout(this.retryTimer);
    const wait = this.backoff;
    this.backoff = Math.min(30000, this.backoff * 2);
    this.retryTimer = setTimeout(() => { if (this.wanted && this.state === 'offline') this.connect().catch(() => {}); }, wait);
  }

  /** The network changed or the app came back to the front: try now instead of waiting. */
  kick() {
    if (!this.wanted) return;
    if (this.state === 'online') { this._ping(); return; }
    if (this.state === 'offline') { this.backoff = 1000; this.connect().catch(() => {}); }
  }

  close(keepWanted = false) {
    this.wanted = keepWanted;
    clearTimeout(this.retryTimer);
    const ws = this.ws;
    if (ws) { const done = () => { try { ws.close(); } catch {} }; this.send({ t: 'bye' }).then(done, done); }
    this._closed();
    this.setState('offline', { reason: 'closed' });
  }
}

/** Find the PC on this Wi-Fi from the address alone: its public key, to pin, and its name. */
export async function probe(addr, port = L.DEFAULT_PORT) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 4000);
  try {
    const host = addr.includes(':') && !addr.startsWith('[') ? `[${addr}]` : addr;
    const r = await fetch(`http://${host}:${port}/nexus`, { signal: ctrl.signal });
    const j = await r.json();
    if (!j?.nexus || !j.k) throw new Error('not a Nexus PC');
    return { pub: j.k, name: j.name, id: j.id, port: j.port || port, addrs: [addr], fingerprint: await L.fingerprint(j.k) };
  } finally { clearTimeout(t); }
}

export const parseLinkUrl = L.parseLinkUrl;
export const fingerprint = L.fingerprint;
