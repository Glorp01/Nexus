// Builds Nexus.exe and installs it to %LOCALAPPDATA%\Programs\Nexus (outside OneDrive).
// Usage: npm run package
import { packager } from '@electron/packager';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const programs = path.join(process.env.LOCALAPPDATA || root, 'Programs');
const target = path.join(programs, 'Nexus');
const staging = path.join(programs, '.nexus-build');

// Files an earlier update had to move aside because a running Nexus held them (see below).
function removeLeftovers(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (/\.old-\d+$/.test(e.name)) { try { fs.rmSync(p, { recursive: true, force: true }); } catch {} }
    else if (e.isDirectory() && e.name !== 'app') removeLeftovers(p);
  }
}
removeLeftovers(target);

fs.rmSync(staging, { recursive: true, force: true });
const [built] = await packager({
  dir: root,
  out: staging,
  name: 'Nexus',
  executableName: 'Nexus',
  platform: 'win32',
  arch: 'x64',
  icon: path.join(root, 'build', 'icon.ico'),
  asar: false, // keep files plain so the MCP server script can be run directly
  overwrite: true,
  prune: true,
  appCopyright: 'Nexus',
  win32metadata: { CompanyName: 'Nexus', FileDescription: 'Nexus', ProductName: 'Nexus', InternalName: 'Nexus' },
  // the phone app's source and build files stay out; its finished APK (mobile/release) goes in, so
  // this PC can offer it to linked phones as an update
  ignore: [/^\/scripts($|\/)/, /^\/test($|\/)/, /^\/docs($|\/)/, /^\/build\/icon\.png$/, /^\/\.claude($|\/)/, /^\/\.git($|\/)/, /\.md$/, /^\/mobile\/(?!release(\/|$))/],
});

// Never delete the install folder file by file: if Nexus.exe is running (the app is open,
// or an AI app is running its MCP server) that would leave a half-deleted install.
// Renaming the folder either fully succeeds or, when something inside is in use, changes nothing.
if (!fs.existsSync(target)) {
  fs.renameSync(built, target);
} else {
  const old = `${target}.old-${Date.now()}`;
  let moved = false;
  try { fs.renameSync(target, old); moved = true; } catch {}
  if (moved) {
    fs.renameSync(built, target);
    fs.rmSync(old, { recursive: true, force: true });
  } else {
    // In use: replace the app code wholesale, and copy every runtime file over in place.
    const app = path.join(target, 'resources', 'app');
    if (fs.existsSync(app)) {
      const oldApp = `${app}.old-${Date.now()}`;
      fs.renameSync(app, oldApp);
      fs.rmSync(oldApp, { recursive: true, force: true });
    }
    const skipped = [];
    const moved = [];
    const same = (a, b) => {
      try { return fs.statSync(a).size === fs.statSync(b).size && fs.readFileSync(a).equals(fs.readFileSync(b)); } catch { return false; }
    };
    const stamp = Date.now();
    fs.cpSync(built, target, {
      recursive: true, force: true,
      filter: (src, dest) => {
        if (fs.statSync(src).isDirectory()) return true;
        try { fs.copyFileSync(src, dest); } catch {
          // Windows won't overwrite a file a running program holds (Nexus.exe while an AI app runs
          // its MCP server), but it will rename it: move the old copy aside, removed next time.
          if (same(src, dest)) return false;
          const aside = `${dest}.old-${stamp}`;
          try { fs.renameSync(dest, aside); fs.copyFileSync(src, dest); moved.push(path.relative(built, src)); }
          catch {
            if (!fs.existsSync(dest) && fs.existsSync(aside)) { try { fs.renameSync(aside, dest); } catch {} }
            skipped.push(path.relative(built, src));
          }
        }
        return false; // copied (or skipped) above
      },
    });
    if (moved.length) console.log(`In use, replaced (the old copy is removed on the next update): ${moved.join(', ')}`);
    if (skipped.length) console.log(`In use, left as-is: ${skipped.join(', ')}`);
    console.log('Updated in place because Nexus was running.');
  }
}
fs.rmSync(staging, { recursive: true, force: true });
console.log(`Installed to ${target}`);
