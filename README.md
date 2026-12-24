# Nexus

**One second brain shared by Claude, ChatGPT and Gemini.**

Nexus is a Windows app that remembers your AI conversations. Every chat is distilled into short
memories and summaries, filed by topic and drawn as a living map. Whichever AI you talk to next
gets the memories that matter from all the others, so you never have to explain yourself twice.

Everything stays on your own computer. There is no Nexus account and no Nexus server.

![Neural shows an upright multicolour particle brain and a spine with paired branches](screenshots/neural.png)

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
- **Follow a topic through time.** In *Brain → Neural*, recent entries gather in the brain.
  Older entries follow the cord and paired branches. *Flow* colours the strands from crown
  to spine. Choose *Topic* to trace a subject, or select a point to open its entry.
- **Explore Neural.** Drag sideways for a profile view. *Motion → Camera → Level* returns to
  the front. Choose *Free* to tilt or *Spin* to turn automatically. The default palette is
  Spectrum. Try Pearl for pale gold and violet. Toggle *Words* to see short titles, *Glass*
  for the outer surface and *Fibres* for the paths and travelling lights.
- **Move between views.** Drag the slider to watch the same entries move between Brain and your
  last shape or chart. *Shapes → Timeline* brings together the earlier Threads and Timeline views.
  Use *Style* in Spheres, Wheel, Bars or Heatmap to switch layouts. In Wheel, choose *Bands* for
  two levels of grouping or *Chords* to see links between groups.
- **Focus the map.** Drag across the activity strip to select a period. Double-click it to clear
  the dates. Open *Brief* to read decisions, questions, plans, notes and chats in the selection.
- **Set up your workspace.** Press `V` for filters, grouping, axes, colours, motion and saved views.
  Use `B` to cycle through layouts, `L` for links and `W` for words. `Ctrl+J` opens the assistant.
- **Grow a black hole.** In *Galaxy*, press `B` or the ringed button above the map. The more entries
  you have, the bigger it is and the more it shows, from a small ring of embers to a wide disk with
  arms, flares and jets, while grains of every topic's light spiral into it.
- **Explore it as pages.** Press `E` for an overview of what your brain holds and how it grew, cards
  you can filter, a day-by-day journal, and a picture of which AI each memory came through.
- **See the numbers.** *Charts* shows how your attention moved between topics, your pace with an
  estimate of where it's heading, words on the rise, and which memories your AIs really use.
  *Calculate* answers things like "decisions by month", and you can keep answers on a dashboard.
- **Walk your landscape.** Your topics as glowing hills that grow as you play back time.
- **Find connections.** Your key memories, gaps between topics, and the path between any two things.
- **Arrange and remember.** Lay memories out on a *Board*, or let *Review* bring them back before
  they fade.
- **Keep it tidy.** *Explore → Tidy up* finds memories that repeat each other, disagree or have gone
  out of date. You decide what to merge, keep or forget, and nothing changes until you do.
- **Backups.** Nexus saves a copy of your brain on your PC every day. If you want, it also copies each
  one to a folder on your drive (Google Drive, OneDrive, Dropbox or an external disk). Turn either on
  or off, or go back to an earlier copy, in *Settings → Backup*.
- **Notes and reminders.** Write notes in Markdown, attach images, and set reminders that show up
  as Windows notifications. Ask any AI to "save a note" or "remind me tomorrow at 9".
- **Agents.** Give an AI a task in a folder and watch it work, step by step, approving what it
  may do.
- **Connect your other AI apps.** One click adds Nexus to Claude Desktop, Claude Code and Gemini
  CLI over MCP, so they can search and add to the same memory. For ChatGPT or Gemini on the web,
  copy a memory brief into their custom instructions.

![Creating your Nexus account on first launch](screenshots/signup.png)

![The Brief panel beside Neural in the Ocean palette](screenshots/brief.png)

![Wheel divides the entries into months and draws one band per kind](screenshots/wheel.png)

![Spheres groups entries into one globe per topic](screenshots/shapes.png)

![Spikes shows daily activity as columns of particles](screenshots/data.png)

![The Galaxy view: topics as constellations](screenshots/galaxy.png)

![Explore: what your brain holds, how it grew and which questions are still open](screenshots/explore.png)

![Landscape: every topic is a hill, and every light on it is a memory](screenshots/landscape.png)

![Charts: topics over time, your pace, and words on the move](screenshots/charts.png)

![Tidy up: memories that disagree, side by side, with a button to keep the right one](screenshots/tidy.png)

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
- Backups hold your memories, chats, notes, topics and images, never your API keys or sign-in. The
  copies on your drive are not encrypted, so keep them in a folder only you can open.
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
