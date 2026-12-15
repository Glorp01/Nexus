// The link between your PC and your phone. Shared by the desktop (Node) and the phone (WebView):
// both use WebCrypto, so the same code runs on each side.
//
// Handshake (the Noise "NK" pattern): the phone already knows the PC's public key (from the QR
// code, or pinned the first time it signed in). It sends a fresh key; the PC answers with a fresh
// key of its own. Both sides mix ECDH(phone, PC) and ECDH(phone, PC fresh) into one AES-256-GCM key,
// salted with a hash of everything said so far. So only the real PC can read the traffic, a
// recorded session can't be replayed, and old sessions stay sealed even if a key leaks later.
// Every frame after the greeting is a binary [flags | iv | ciphertext]; big ones are deflated first.
'use strict';

const PROTOCOL = 1;
const DEFAULT_PORT = 47821;
const PW_ITERS = 600000; // PBKDF2-SHA256 rounds for the account password
const subtle = () => globalThis.crypto.subtle;
const te = new TextEncoder();
const td = new TextDecoder();
const hasBuffer = typeof Buffer !== 'undefined';

// ---------------------------------------------------------------- base64url
function toB64u(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (hasBuffer) return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64url');
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64u(str) {
  const s = String(str || '');
  if (hasBuffer) return new Uint8Array(Buffer.from(s, 'base64url'));
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b + '='.repeat((4 - (b.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const randomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));
const randomB64u = (n = 16) => toB64u(randomBytes(n));
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

/** Compare two strings without leaking where they differ. */
function sameString(a, b) {
  const x = te.encode(String(a)), y = te.encode(String(b));
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] || 0) ^ (y[i] || 0);
  return d === 0;
}

// ---------------------------------------------------------------- keys
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };

/** The PC's long-lived key pair, made once when you create your account. */
async function generateHubKeys() {
  const kp = await subtle().generateKey(ECDH, true, ['deriveBits']);
  return {
    pub: toB64u(await subtle().exportKey('raw', kp.publicKey)),
    priv: toB64u(await subtle().exportKey('pkcs8', kp.privateKey)),
  };
}
const importPrivate = (pkcs8) => subtle().importKey('pkcs8', fromB64u(pkcs8), ECDH, false, ['deriveBits']);
const importPublic = (raw) => subtle().importKey('raw', fromB64u(raw), ECDH, true, []);

async function ephemeral() {
  const kp = await subtle().generateKey(ECDH, true, ['deriveBits']);
  return { privateKey: kp.privateKey, pub: toB64u(await subtle().exportKey('raw', kp.publicKey)) };
}
async function ecdh(myPrivate, theirPub) {
  return new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: await importPublic(theirPub) }, myPrivate, 256));
}
async function transcript(hubPub, ce, cn, se, sn) {
  return toB64u(await subtle().digest('SHA-256', te.encode(['nexus-link-v1', hubPub, ce, cn, se, sn].join('|'))));
}
async function sessionKey(secrets, th) {
  const hk = await subtle().importKey('raw', concat(...secrets), 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: fromB64u(th), info: te.encode('nexus-link-v1 key') },
    hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}
const isB64u = (s, min, max) => typeof s === 'string' && s.length >= min && s.length <= max && /^[A-Za-z0-9_-]+$/.test(s);

// ---------------------------------------------------------------- handshake
/** Phone: the first frame. Keep `st` for clientFinish. */
async function clientHello() {
  const e = await ephemeral();
  const n = randomB64u(16);
  return { st: { e, n }, frame: { t: 'hello', v: PROTOCOL, e: e.pub, n } };
}

/** PC: answer a hello. Returns the session key, the transcript hash and the reply frame. */
async function hubAccept(hubPrivate, hubPub, hello) {
  if (!hello || hello.t !== 'hello' || !isB64u(hello.e, 80, 100) || !isB64u(hello.n, 16, 64)) throw new Error('bad hello');
  const s = await ephemeral();
  const sn = randomB64u(16);
  const es = await ecdh(hubPrivate, hello.e);
  const ee = await ecdh(s.privateKey, hello.e);
  const th = await transcript(hubPub, hello.e, hello.n, s.pub, sn);
  return { key: await sessionKey([es, ee], th), th, frame: { t: 'hey', v: PROTOCOL, e: s.pub, n: sn } };
}

/** Phone: finish with the PC's reply. Fails (later, at the first frame) if it isn't really your PC. */
async function clientFinish(st, hubPub, hey) {
  if (!hey || hey.t !== 'hey' || !isB64u(hey.e, 80, 100) || !isB64u(hey.n, 16, 64)) throw new Error('bad reply');
  const es = await ecdh(st.e.privateKey, hubPub);
  const ee = await ecdh(st.e.privateKey, hey.e);
  const th = await transcript(hubPub, st.e.pub, st.n, hey.e, hey.n);
  return { key: await sessionKey([es, ee], th), th };
}

// ---------------------------------------------------------------- frames
async function pump(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}
const canZip = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

/** Encrypt one message: [flags][12-byte iv][ciphertext]. flags bit 0 = deflated. */
async function seal(key, obj) {
  let body = te.encode(JSON.stringify(obj));
  let flags = 0;
  if (body.length > 2048 && canZip) { body = await pump(body, new CompressionStream('deflate-raw')); flags |= 1; }
  const iv = randomBytes(12);
  const head = new Uint8Array([flags]);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: head }, key, body));
  return concat(head, iv, ct);
}
async function open(key, data) {
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (u8.length < 30) throw new Error('short frame');
  const head = u8.subarray(0, 1);
  let body = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: u8.subarray(1, 13), additionalData: head }, key, u8.subarray(13)));
  if (head[0] & 1) body = await pump(body, new DecompressionStream('deflate-raw'));
  return JSON.parse(td.decode(body));
}

// ---------------------------------------------------------------- account password
const normalizeEmail = (e) => String(e || '').trim().toLowerCase();

/** The key a password stands for. The PC keeps this (encrypted), never the password itself. */
async function passwordKey(password, salt, iters = PW_ITERS) {
  const base = await subtle().importKey('raw', te.encode(String(password).normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  return toB64u(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64u(salt), iterations: iters }, base, 256));
}
/** Signing in proves the password for this one connection only, so it can't be replayed or relayed. */
async function loginProof(pwKey, th) {
  const k = await subtle().importKey('raw', fromB64u(pwKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toB64u(await subtle().sign('HMAC', k, te.encode(`nexus-login-v1|${th}`)));
}

/** A short code to compare by eye, e.g. "K7Q2-9XMF". */
async function fingerprint(pubRaw) {
  const h = new Uint8Array(await subtle().digest('SHA-256', fromB64u(pubRaw)));
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 8; i++) out += A[h[i] % 32];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}
async function sha256Hex(bytes) {
  const h = new Uint8Array(await subtle().digest('SHA-256', bytes));
  return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------- the link code in the QR
function makeLinkUrl({ name, pub, addrs, port, code }) {
  const q = new URLSearchParams({ v: String(PROTOCOL), n: name || 'My PC', k: pub, a: addrs.join(','), p: String(port) });
  if (code) q.set('c', code);
  return `nexus://link?${q.toString()}`;
}
function parseLinkUrl(str) {
  const s = String(str || '').trim();
  const m = s.match(/^nexus:\/\/link\/?\?(.+)$/i);
  if (!m) return null;
  const q = new URLSearchParams(m[1]);
  const pub = q.get('k');
  const addrs = (q.get('a') || '').split(',').map((x) => x.trim()).filter((x) => /^[\w.:-]+$/.test(x));
  if (!isB64u(pub, 80, 100) || !addrs.length) return null;
  return { v: Number(q.get('v') || 1), name: (q.get('n') || 'My PC').slice(0, 60), pub, addrs, port: Number(q.get('p')) || DEFAULT_PORT, code: q.get('c') || '' };
}

module.exports = {
  PROTOCOL, DEFAULT_PORT, PW_ITERS,
  toB64u, fromB64u, randomB64u, randomBytes, sameString,
  generateHubKeys, importPrivate, importPublic,
  clientHello, hubAccept, clientFinish, seal, open,
  normalizeEmail, passwordKey, loginProof, fingerprint, sha256Hex,
  makeLinkUrl, parseLinkUrl,
};
