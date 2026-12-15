// Bundles the phone app into www/ (what Capacitor packs into the APK).
//   node build.mjs            production build
//   node build.mjs --serve    rebuilds on change and serves www/ on http://localhost:5199 (testing in a browser)
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(root, 'www');
const dev = process.argv.includes('--dev') || process.argv.includes('--serve');
const serve = process.argv.includes('--serve');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.copyFileSync(path.join(root, 'src', 'index.html'), path.join(out, 'index.html'));

const options = {
  entryPoints: [path.join(root, 'src', 'app.js')],
  bundle: true,
  format: 'esm',
  target: ['chrome111'],
  outdir: out,
  splitting: true, // the AI companies' own code loads only when the phone first answers a question itself
  chunkNames: 'js/[name]-[hash]',
  minify: !dev,
  sourcemap: dev ? 'inline' : false,
  legalComments: 'none',
  loader: { '.woff2': 'file', '.woff': 'file', '.png': 'file' },
  assetNames: 'assets/[name]-[hash]',
  logLevel: 'info',
};

if (serve) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  const { port } = await ctx.serve({ servedir: out, port: 5199, host: '127.0.0.1' });
  console.log(`serving www/ on http://localhost:${port}`);
} else {
  const r = await esbuild.build({ ...options, metafile: true });
  const size = (f) => (fs.statSync(path.join(out, f)).size / 1024).toFixed(0);
  console.log(`built www/: app.js ${size('app.js')} KB, app.css ${size('app.css')} KB`);
  void r;
}
