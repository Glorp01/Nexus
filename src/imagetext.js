// Images inside a note's text. No file access here, so the phone app can use it too.
'use strict';

const NOTE_IMG_RE = /!\[([^\]]*)\]\(nexus-img:\/\/i\/(img_[a-z0-9]+\.(?:png|jpg|gif|webp))\)/g;

/** Images embedded in a note's Markdown: [{ name, file }]. */
function noteImages(body) {
  return [...String(body || '').matchAll(NOTE_IMG_RE)].map((m) => ({ name: m[1] || 'image', file: m[2] }));
}

/** Note text for the AIs: image links become a short tag (with the file's path, if pathOf is given). */
function noteText(body, pathOf = null) {
  return String(body || '').replace(NOTE_IMG_RE, (_, alt, file) => `[image: ${alt || 'untitled'}${pathOf ? ` — ${pathOf(file)}` : ''}]`);
}

module.exports = { noteImages, noteText };
