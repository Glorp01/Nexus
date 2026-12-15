// What an agent may do by itself. Every tool is set to ask Nexus about everything, and this
// file answers: 'allow', 'deny', or 'ask' (a card for the user). When unsure, it asks.
'use strict';

const fs = require('fs');
const path = require('path');

const isWin = process.platform === 'win32';
const NEXUS_WRITES = new Set(['create_note', 'append_to_note', 'remember', 'save_conversation']);
// folders that change how tools behave, so an edit there always asks
const PROTECTED = /(^|[\\/])(\.git|\.claude|\.codex|\.agents|\.gemini|\.vscode|\.husky|\.github)([\\/]|$)|(^|[\\/])\.mcp\.json$/i;

/** The real location of a path, following links in the part that already exists. */
function realish(p) {
  const tail = [];
  let cur = path.resolve(p);
  for (;;) {
    try { return path.join(fs.realpathSync.native(cur), ...tail); } catch {}
    const up = path.dirname(cur);
    if (up === cur) return path.resolve(p);
    tail.unshift(path.basename(cur));
    cur = up;
  }
}
const norm = (p) => (isWin ? p.toLowerCase() : p);

function cleanPath(p) {
  let s = String(p || '').trim();
  if (s.startsWith('file://')) { try { s = require('url').fileURLToPath(s); } catch { return ''; } }
  if (isWin && /^\/[a-z]:/i.test(s)) s = s.slice(1);
  if (isWin && /^\/[a-z]\//i.test(s)) s = `${s[1]}:${s.slice(2)}`; // Git Bash: /c/Users
  return s;
}

function inFolder(folder, p) {
  const s = cleanPath(p);
  if (!folder || !s || s.startsWith('~')) return false;
  if (/^[\\/]{2}/.test(s) && !/^[\\/]{2}/.test(folder)) return false; // never reach out to network shares
  if (isWin && s.replace(/^[a-z]:/i, '').includes(':')) return false; // alternate streams, odd drives
  const root = norm(realish(folder));
  const full = norm(realish(path.resolve(folder, s)));
  return full === root || full.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
}

/** Codex wraps commands in a shell; show and judge the command itself. */
function unwrap(cmd) {
  const s = String(cmd || '').trim();
  const m = s.match(/^"?[^"']*?\b(?:pwsh|powershell|bash|sh|cmd)(?:\.exe)?"?\s+(?:-NoProfile\s+|-l\s+)*(?:-Command|-lc|-c|\/c)\s+(['"])([\s\S]*)\1$/i);
  if (!m) return s;
  return m[1] === "'" ? m[2].replace(/'\\''/g, "'") : m[2].replace(/\\(["\\])/g, '$1');
}

const LOOKERS = new Set(['cat', 'type', 'get-content', 'gc', 'ls', 'dir', 'get-childitem', 'gci', 'head', 'tail', 'wc', 'pwd', 'get-location', 'grep', 'rg', 'select-string', 'select-object', 'measure-object', 'test-path', 'findstr', 'echo', 'write-output']);

/** True only for simple commands that can just look at things inside the folder. */
function isPlainRead(command, folder, cwd = folder) {
  // several looks in a row are fine as long as each one is
  const s = unwrap(command).replace(/\s&&\s/g, ' ; ').replace(/[;\s]+$/, '');
  if (!s || /[&<>$(){}`\r\n@%\x00]/.test(s)) return false;
  if (!inFolder(folder, cwd)) return false;
  return s.split(/[|;]/).every((seg) => {
    // every word is either bare or fully quoted; anything cleverer asks
    if (!/^(\s*("[^"]*"|'[^']*'|[^\s"']+)(?=\s|$))+\s*$/.test(seg)) return false;
    const words = seg.trim().match(/"[^"]*"|'[^']*'|[^\s"']+/g) || [];
    if (/^(cd|set-location)$/i.test(words[0] || '') && words.length === 2) {
      const to = words[1].replace(/^["']|["']$/g, '');
      return norm(realish(path.resolve(cwd, cleanPath(to)))) === norm(realish(cwd));
    }
    if (!words.length || !LOOKERS.has(words[0].toLowerCase())) return false;
    return words.slice(1).every((w) => {
      if (/^--?(pre|pre-glob|hostname-bin|search-zip|z)\b/i.test(w)) return false; // rg can start programs with these
      const eq = /^-[^=:]*[=:]/.exec(w);
      const raw = (eq ? w.slice(eq[0].length) : w).replace(/^["']|["']$/g, '');
      if (raw.startsWith('-') && /\.\.|[\\/]/.test(raw)) return false;
      if (/,/.test(raw) || /[*?\]][^\\/]*[\\/]/.test(raw)) return false; // lists, and patterns that cross folders
      // bash drops single backslashes, PowerShell keeps them: both readings must stay inside
      return [...new Set([raw, raw.replace(/\\/g, '')])].every((v) => {
        if (/(^|[\\/])\.\.([\\/]|$)/.test(v) || v.startsWith('~')) return false;
        if (v !== raw && /^[a-z]:/i.test(raw)) return true; // C:\dir without its backslashes is not a place
        if (/^([\\/]|[a-z][\w.-]*:)/i.test(v)) return inFolder(folder, v);
        // a name inside the folder could still be a link that leads out of it
        if (!v.startsWith('-')) return inFolder(folder, path.resolve(cwd, v));
        return true;
      });
    });
  });
}

// tools whose second word says what they do; everything else is remembered word for word
const DEV_TOOLS = /^(npm|pnpm|yarn|bun|git|pip3?|uv|cargo|dotnet|go|gradle|mvn)$/i;
const RUNS_ANYTHING = /^(run|run-script|exec|x|dlx|tool|config|explore)$/i;
/** What "Allow for this task" covers: the same program and subcommand, or the exact command if it's anything but simple. */
function commandRule(command) {
  const s = unwrap(command);
  const w = s.split(/\s+/);
  const simple = !/[;&|<>$(){}`\r\n@%"']/.test(s) && w.length >= 2 && DEV_TOOLS.test(w[0]) && /^[a-z][\w:.-]*$/i.test(w[1]) && !RUNS_ANYTHING.test(w[1]);
  return simple ? { key: `cmd:${w[0]} ${w[1]}`, label: `${w[0]} ${w[1]}` } : { key: `cmd=${s}`, label: null };
}

function ruleFor(req) {
  if (req.kind === 'command') return commandRule(req.command);
  if (req.kind === 'edit') return { key: `edit:${(req.paths || []).map(cleanPath).join('|')}`, label: null };
  if (req.kind === 'read') return { key: `read:${(req.paths || []).map(cleanPath).join('|')}`, label: null };
  return { key: `${req.kind}:${req.tool || ''}`, label: null };
}

/**
 * run: { access: 'look' | 'commands' | 'all', nexusOnly, folder, allowPaths: [], rules: [] }
 * req: { kind: 'read' | 'edit' | 'command' | 'nexus' | 'search-web' | 'fetch-web' | 'other', paths, command, cwd, tool }
 */
function decide(run, req) {
  const look = run.access === 'look';
  const paths = req.paths || [];
  if (req.kind === 'nexus') {
    if (!NEXUS_WRITES.has(req.tool)) return 'allow';
    if (look) return 'deny';
    if (run.access === 'all' && !run.rules?.includes(ruleFor(req).key)) return 'ask';
    return 'allow';
  }
  if (req.kind === 'search-web') return 'allow';
  const allowed = (p) => (run.allowPaths || []).some((a) => norm(realish(a)) === norm(realish(path.resolve(run.folder, cleanPath(p)))));
  if (req.kind === 'read' && paths.length && paths.every((p) => allowed(p) || (!run.nexusOnly && inFolder(run.folder, p)))) return 'allow';
  if (run.nexusOnly) return req.kind === 'fetch-web' ? 'ask' : 'deny';
  if (req.kind === 'command' && isPlainRead(req.command, run.folder, req.cwd || run.folder)) return 'allow';
  if (look && ['edit', 'command', 'other'].includes(req.kind)) return 'deny';
  if (run.rules?.includes(ruleFor(req).key)) return 'allow';
  if (req.kind === 'edit' && run.access === 'commands' && paths.length
    && paths.every((p) => inFolder(run.folder, p) && !PROTECTED.test(path.relative(realish(run.folder), realish(path.resolve(run.folder, cleanPath(p))))))) return 'allow';
  return 'ask';
}

module.exports = { decide, inFolder, isPlainRead, commandRule, ruleFor, unwrap, cleanPath, realish, NEXUS_WRITES };
