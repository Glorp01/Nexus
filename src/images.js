// Images attached to chats and notes. Each one is saved once in brain/images/ and
// referenced by file name: chat messages keep { file, name, mime }, notes embed
// ![name](nexus-img://i/<file>) in their Markdown.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { noteImages, noteText: plainNoteText } = require('./imagetext');

const MAX_BYTES = 20 * 1024 * 1024;
const FILE_RE = /^img_[a-z0-9]+\.(png|jpg|gif|webp)$/;
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const MIME = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

const imageDir = (brainDir) => path.join(brainDir, 'images');
const urlFor = (file) => `nexus-img://i/${file}`;

/** The real type, from the first bytes; the name or claimed type can't be trusted. */
function sniff(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.toString('ascii', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

const cleanName = (name, ext) => {
  // the name becomes Markdown alt text in notes, so brackets and the like are dropped
  const n = String(name || '').replace(/[\[\]()<>"]/g, '').replace(/[\\\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return n || `image.${ext}`;
};

/** Save image bytes; returns { file, name, mime, size } or throws a readable error. */
function saveImage(brainDir, { name, data, w, h }) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data || []);
  if (!buf.length) throw new Error('That image was empty.');
  if (buf.length > MAX_BYTES) throw new Error('That image is too large (20 MB max).');
  const mime = sniff(buf);
  if (!mime) throw new Error(`${name || 'That file'} isn't a PNG, JPG, GIF or WebP image.`);
  const ext = EXT[mime];
  const dir = imageDir(brainDir);
  fs.mkdirSync(dir, { recursive: true });
  const file = `img_${Date.now().toString(36)}${crypto.randomBytes(5).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(dir, file), buf);
  const ref = { file, name: cleanName(name, ext), mime, size: buf.length };
  if (w > 0 && h > 0) { ref.w = Math.round(w); ref.h = Math.round(h); }
  return ref;
}

/** Full path for a stored image, or null if the name isn't one of ours. */
function imagePath(brainDir, file) {
  const f = String(file || '');
  return FILE_RE.test(f) ? path.join(imageDir(brainDir), f) : null;
}

/** { mime, data (base64), path } for sending to an AI, or null if it's gone. */
function loadImage(brainDir, file) {
  const p = imagePath(brainDir, file);
  if (!p) return null;
  try {
    const buf = fs.readFileSync(p);
    return { mime: MIME[p.split('.').pop()], data: buf.toString('base64'), path: p };
  } catch { return null; }
}

function deleteImages(brainDir, files) {
  for (const f of files) {
    const p = imagePath(brainDir, f);
    if (p) fs.rm(p, { force: true }, () => {});
  }
}

/** Note text for the AIs: image links become a short tag (optionally with the file's path). */
const noteText = (body, brainDir = null) => plainNoteText(body, brainDir ? (file) => imagePath(brainDir, file) : null);

module.exports = { imageDir, saveImage, loadImage, imagePath, deleteImages, noteImages, noteText, urlFor, sniff, MIME, FILE_RE };
