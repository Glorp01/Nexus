// Draws the Nexus app icon (a see-through brain with a small web of coloured dots inside, on a dark tile)
// and writes build/icon.png + build/icon.ico, and renderer/logo.png for the title bar.
// The drawing itself is in icon.html. Run with: npm run icon
'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const SIZES = [256, 96, 64, 48, 40, 32, 24, 20, 16];

function toIco(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4);
  const entries = [];
  let offset = 6 + 16 * pngs.length;
  for (const { size, buf } of pngs) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2); e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
    e.writeUInt32LE(buf.length, 8); e.writeUInt32LE(offset, 12);
    offset += buf.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.buf)]);
}

app.whenReady().then(async () => {
  // webSecurity is off only so this local page may import its modules from disk
  const win = new BrowserWindow({ show: false, webPreferences: { webSecurity: false } });
  win.webContents.on('console-message', (e) => { if (e.level === 'error') console.error(e.message); });
  await win.loadFile(path.join(__dirname, 'icon.html'));
  const draw = async (size, tile = true) => Buffer.from((await win.webContents.executeJavaScript(`draw(${size}, ${tile})`)).split(',')[1], 'base64');
  const out = path.join(__dirname, '..', 'build');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'icon.png'), await draw(512));
  const pngs = [];
  for (const size of SIZES) pngs.push({ size, buf: await draw(size) });
  fs.writeFileSync(path.join(out, 'icon.ico'), toIco(pngs));
  fs.writeFileSync(path.join(__dirname, '..', 'renderer', 'logo.png'), await draw(72, false));
  console.log('wrote build/icon.png, build/icon.ico and renderer/logo.png');
  app.quit();
}).catch((err) => { console.error(err); app.exit(1); });
