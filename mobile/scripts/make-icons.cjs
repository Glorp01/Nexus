// Draws Nexus's Android icons from the same see-through brain as the desktop icon (scripts/icon.html),
// into android/app/src/main/res: the adaptive launcher icon (foreground, background and the one-colour shape for themed icons), round and legacy
// icons, the white notification icon and the launch splash; and into src/img, the brain on the
// phone's welcome screen. Run: npx electron mobile/scripts/make-icons.cjs
'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const RES = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'res');
const DENS = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const SPLASH = {
  drawable: [480, 320],
  'drawable-land-mdpi': [480, 320], 'drawable-land-hdpi': [800, 480], 'drawable-land-xhdpi': [1280, 720], 'drawable-land-xxhdpi': [1600, 960], 'drawable-land-xxxhdpi': [1920, 1280],
  'drawable-port-mdpi': [320, 480], 'drawable-port-hdpi': [480, 800], 'drawable-port-xhdpi': [720, 1280], 'drawable-port-xxhdpi': [960, 1600], 'drawable-port-xxxhdpi': [1280, 1920],
};

// runs in icon.html, beside its draw(size, tile)
const PAGE = `
const picture = async (url) => { const i = new Image(); i.src = url; await i.decode(); return i; };
const clear = await picture(draw(1024, false));
const canvas = (W, H) => { const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; return [c, g]; };
const put = (g, W, H, size, up = 0, pic = clear) => g.drawImage(pic, (W - size) / 2, (H - size) / 2 - up, size, size);
const dark = (g, W, H) => { const S = Math.max(W, H), b = g.createRadialGradient(W / 2, H * 0.46, 0, W / 2, H / 2, S * 0.7); b.addColorStop(0, '#141a2e'); b.addColorStop(0.55, '#0a0c15'); b.addColorStop(1, '#050508'); g.fillStyle = b; g.fillRect(0, 0, W, H); };
window.make = async (kind, W, H = W) => {
  const [c, g] = canvas(W, H), S = Math.min(W, H);
  if (kind === 'fg') put(g, W, H, S * 0.56);                              // inside the part every launcher shows
  if (kind === 'bg') dark(g, W, H);
  if (kind === 'round') { g.beginPath(); g.arc(W / 2, H / 2, S / 2, 0, 7); g.clip(); dark(g, W, H); put(g, W, H, S * 0.74); }
  if (kind === 'splash') { g.fillStyle = '#0b0b0b'; g.fillRect(0, 0, W, H); put(g, W, H, S * 0.4); }
  if (kind === 'mark') put(g, W, H, S);
  if (kind === 'mono') put(g, W, H, S * 0.5, 0, await picture(await make('stat', 256)));  // the themed icon: Android paints this shape in the wallpaper's colours
  if (kind === 'stat') { // Android tints it: the brain's outline in solid white, with a small web cut out
    const B = 512, [s, q] = canvas(B, B);
    q.drawImage(clear, 16, 16, B - 32, B - 32);
    const im = q.getImageData(0, 0, B, B), d = im.data;
    for (let y = 0; y < B; y++) { // filled from edge to edge on every line, so it has no holes
      let a = -1, z = -1;
      for (let x = 0; x < B; x++) if (d[(y * B + x) * 4 + 3] > 60) { if (a < 0) a = x; z = x; }
      for (let x = 0; x < B; x++) { const i = (y * B + x) * 4; d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = a >= 0 && x >= a && x <= z ? 255 : 0; }
    }
    q.putImageData(im, 0, 0);
    q.globalCompositeOperation = 'destination-out'; q.lineWidth = 24; q.lineCap = 'round';
    const hub = [262, 215];
    for (const [x, y] of [[135, 225], [215, 110], [375, 145], [385, 265]]) { q.beginPath(); q.moveTo(...hub); q.lineTo(x, y); q.stroke(); q.beginPath(); q.arc(x, y, 33, 0, 7); q.fill(); }
    q.beginPath(); q.arc(...hub, 45, 0, 7); q.fill();
    let o = s; while (o.width > W * 2) { const [n, k] = canvas(o.width >> 1, o.width >> 1); k.drawImage(o, 0, 0, n.width, n.width); o = n; }
    g.drawImage(o, 0, 0, W, H);
  }
  return c.toDataURL('image/png');
};
return true;`;

const save = (file, url) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64')); };

app.whenReady().then(async () => {
  // webSecurity is off only so this local page may import its modules from disk
  const win = new BrowserWindow({ show: false, webPreferences: { webSecurity: false } });
  win.webContents.on('console-message', (e) => { if (e.level === 'error') console.error(e.message); });
  await win.loadFile(path.join(__dirname, '..', '..', 'scripts', 'icon.html'));
  const run = (code) => win.webContents.executeJavaScript(code);
  await run(`(async () => {${PAGE}})()`);
  const make = (kind, w, h = w) => run(`make(${JSON.stringify(kind)}, ${w}, ${h})`);
  const res = async (rel, url) => save(path.join(RES, rel), await url);
  for (const [d, k] of Object.entries(DENS)) {
    const px = (dp) => Math.round(dp * k);
    await res(`mipmap-${d}/ic_launcher_foreground.png`, make('fg', px(108)));
    await res(`mipmap-${d}/ic_launcher_background.png`, make('bg', px(108)));
    await res(`mipmap-${d}/ic_launcher_monochrome.png`, make('mono', px(108)));
    await res(`mipmap-${d}/ic_launcher.png`, run(`draw(${px(48)})`));
    await res(`mipmap-${d}/ic_launcher_round.png`, make('round', px(48)));
    await res(`drawable-${d}/ic_stat_nexus.png`, make('stat', px(24)));
  }
  for (const [dir, [w, h]] of Object.entries(SPLASH)) await res(`${dir}/splash.png`, make('splash', w, h)); // older Androids
  save(path.join(__dirname, '..', 'release-art', 'icon-512.png'), await run('draw(512)'));
  save(path.join(__dirname, '..', 'src', 'img', 'mark.png'), await make('mark', 640));
  save(path.join(__dirname, '..', 'src', 'img', 'icon.png'), await run('draw(256)'));
  console.log('icons written');
  app.quit();
}).catch((err) => { console.error(err); app.exit(1); });
