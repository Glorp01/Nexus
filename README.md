# Nexus

**One second brain shared by Claude, ChatGPT and Gemini.**

Nexus is a Windows app that remembers your AI conversations. Every chat is distilled into short
memories and summaries, filed by topic and drawn as a living map. Whichever AI you talk to next
gets the memories that matter from all the others, so you never have to explain yourself twice.

Everything stays on your own computer. There is no Nexus account and no Nexus server.

![The Web view: every topic is a hub, its chats hang off it, and every memory hangs off the chat it came from](screenshots/web.png)

## Download

**[Download the latest Nexus for Windows](https://github.com/Glorp01/Nexus/releases/latest)** and run
`Nexus-Setup-x.y.z.exe`.

- Windows 10 or 11, 64-bit.
- The installer isn't code-signed yet, so Windows SmartScreen may say it "protected your PC".
  Click **More info → Run anyway**.
- Nexus updates itself. It checks for new versions a little after it starts, and you can check any
  time from **Settings → Updates**. When an update is ready, click **Restart and update**. Your
  brain and settings are kept.

## What it does

- **Your own account, your own AIs.** The first time you open Nexus you create your account (name,
  email and password, kept on your PC), then connect your own AI subscriptions or API keys. Nothing
  is shared with anyone else's copy of Nexus. After that, Nexus opens to a sign-in page unless you
  tick *Keep me signed in*.
- **Lock it with Windows Hello.** Turn on *Settings → Profile → Lock with Windows Hello* and Nexus asks
  for your Windows PIN, fingerprint or face every time it opens, and again after you close it to the
  tray, so other people using your PC can't open your brain.
- **Chat with Claude, ChatGPT and Gemini in one place.** Switch AI mid-conversation; they all see
  the same history and memories. Pick **All** and every AI answers, and the best answer is shown
  first.
- **Use what you already pay for, or an API key.** Each AI runs either through your subscription
  (via the official Claude Code, Codex or Antigravity/Gemini CLI, if you have them installed) or
  through an API key, which is encrypted with Windows' own protection. You don't need all three:
  one AI is enough to start.
- **Import your history.** Drop a ChatGPT or Claude export, or a Google Takeout Gemini export, onto
  the window. Your old chats land on the map straight away, and Nexus distills them into memories.
- **See your brain.** The same entries fly between several views: a linked graph, a galaxy of
  topics, a 3D brain, timelines and more. Search everything with `Ctrl+K`.
- **Notes and reminders.** Write notes in Markdown, attach images, and set reminders that show up
  as Windows notifications. Ask any AI to "save a note" or "remind me tomorrow at 9".
- **Agents.** Give an AI a task in a folder and watch it work, step by step, approving what it
  may do.
- **Connect your other AI apps.** One click adds Nexus to Claude Desktop, Claude Code and Gemini
  CLI over MCP, so they can search and add to the same memory. For ChatGPT or Gemini on the web,
  copy a memory brief into their custom instructions.

![Creating your Nexus account on first launch](screenshots/signup.png)

![The Galaxy view: topics as constellations](screenshots/galaxy.png)

![Settings → Updates: check for and install new versions from inside the app](screenshots/updates.png)

## Nexus on your phone (Android)

The Nexus phone app keeps a full copy of your brain, works offline and syncs with your PC over
your Wi-Fi, end-to-end encrypted.

1. On the PC, open **Settings → Devices & sync**, create a local account and click **Link a
   phone**.
2. Install the Android app (`Nexus.apk` from the [releases page](https://github.com/Glorp01/Nexus/releases/latest),
   or the copy Nexus offers on the PC), then scan the QR code.
3. The first time a phone connects, Windows asks whether Nexus may use the network: allow it.

Later phone updates come from your PC: once the desktop app updates, the phone offers the new
version under **Settings → Updates**.

**Supported phones:** Android 7.0 or newer. **iPhone and iPad (iOS) are not supported**; there is no
iOS app.

## Your data and privacy

- Your brain lives in `%APPDATA%\Nexus` on your PC. **Settings → Import & data** can open that
  folder or export everything.
- Nexus only sends text to the AI you chose to talk to, through that company's own app or API.
- API keys are encrypted with Windows DPAPI and never leave your PC.
- The phone link uses a fresh key exchange per connection (ECDH P-256, AES-256-GCM); your password
  is never stored or sent.

## Build from source

```bash
npm install
npm start          # run from source
npm test           # run the tests
npm run dist       # build the Windows installer into dist/
```

Publishing a release: bump `version` in `package.json`, then run `npm run release` with a
`GH_TOKEN` that can write to this repo. It builds the installer and uploads it, with `latest.yml`,
to a draft GitHub release; publish the draft and every installed copy picks it up.

The phone app lives in `mobile/` (Capacitor, Android only). Building a signed APK needs your own
signing key, which is never part of this repo.

## License

Nexus is free to download and use, but it is **not open source**. You may not copy, modify, reuse or
redistribute its code or design. See [LICENSE](LICENSE) for the full terms.
