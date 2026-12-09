# Grok Desktop — project guide

## READ THIS FIRST (fresh sessions)

**If this is a new or resumed session whose job is to work on the Grok Desktop app itself** (`C:\Dev\GrokDesktop`), **read this entire file before changing code, installing packages, or “fixing” launchers.**

Do not re-scaffold the app from scratch. Do not assume npm-only workflows when the user prefers double-click launchers. Prefer small, targeted edits to the existing Electron + Node server + renderer layout.

### Source of truth (git)

| | |
|--|--|
| **Main / canonical repo** | https://github.com/dcasselwork123/grokdesktopapp |
| **Local workspace** | `C:\Dev\GrokDesktop` (tracks `origin/main` on that repo) |

That GitHub repo is the **main repo** for this project. Treat it as the only remote source of truth unless the user says otherwise.

**Push policy:** After a **decent-sized** change, commit (if needed) and `git push` to `origin/main` without waiting to be asked. After a **small** change, commit locally if that makes sense, then **ask** before pushing.

| Push now | Ask first |
|----------|-----------|
| New feature, user-visible behavior change, or multi-file bugfix | Typos, copy tweaks, one-liner / few-line fixes, docs-only (`AGENTS.md`, `README.md`), or “not sure this is done” |
| The user said “push this” / “push to GitHub” | Anything that rewrites history (`--force`), opens a PR, or publishes to a non-`main` remote |

Never force-push. Never commit secrets (`~/.grok/auth.json`, API keys, `~/.grok-desktop/config.json`). If push is blocked (auth, conflicts), say so and stop.

---

## What this app is

Claude Desktop–style UI for **Grok Build**:

- Left: session list (from `~/.grok/sessions`; CLI `spawn_subagent` children are hidden)
- Center: chat (streams `grok -p` headless output)
- Bottom: model + effort (+ folder on desktop). The selector offers **Grok 4.7** (default) and **Grok 4.6** only.
- Remote: same UI over Tailscale in mobile Safari while the app is running

No Artifacts / Routines / Customize chrome. Sessions are real Grok sessions (shared with the CLI).

---

## Features (keep these working)

### Sidebar (session list)

CLI **subagent** sessions are omitted from the left list and from search. They still run (the parent turn uses them) and remain on disk for the Grok CLI. Grok Build 1.x sessions live under `~/.grok/sessions/<cwd>/<id>/` (`summary.json` `session_kind` of `subagent` or `subagent_resume`). Grok Build 2 (unified / `agent-host`) sessions live under `~/.grok/agent-host/sessions/<id>/` (`meta.json`, transcript at `agent-host/projects/<slug>/agent-transcripts/<id>/<id>.jsonl`). A child is omitted when its kind or `origin` is `subagent` / `subagent_resume`. The sidebar reads both stores. Sessions whose cwd is a CLI git worktree (`$GROK_HOME/worktrees`, usually `~/.grok/worktrees`) are also omitted. Older chats you renamed and kept using still show even if they were spawned as children. `/btw` side chats are real user sessions and still show.

### Working folder (cwd)

| Context | Behavior |
|---------|----------|
| **Desktop (Electron)** | **Folder** uses the native Windows/macOS directory dialog (`dialog.showOpenDialog` via IPC `pick-folder`). Path is read-only in the UI; click path or folder icon to browse. |
| **Browser / `npm run server`** | Free-text path still works (no Electron dialog). |
| **Changing folder** | If the path differs from the open session’s cwd, the app starts a **new draft chat** in that folder (does not resume the old session). |
| **Mobile** | Folder field is hidden in the composer. On **+ New**, a sheet lists **unique project folders** from existing sessions, or the last folder chosen on the desktop (cannot pick an arbitrary `C:\` path from the phone). |
| **First-seen folder** | Desktop: if the cwd is not in `seenFolders` (`~/.grok-desktop/config.json`), show a one-line composer warning that Grok can read and run against this folder. Record the path after the first successful send or dismiss. A newly cloned repo is first-seen. Mobile already picked a known project — no extra nag. |

IPC: `electron/main.js` → `pick-folder`; `electron/preload.js` → `grokDesktop.pickFolder()`.

### Access control (permission mode)

| Context | Mode |
|---------|------|
| **Desktop default** | **Full access** — `--permission-mode bypassPermissions`. Tools run without asking. |
| **Desktop Auto** | `--permission-mode auto`. The CLI classifier approves routine tools and still stops on risky ones. |
| **Desktop Safer** | `--permission-mode dontAsk`. Tools are denied and the turn usually cancels. Talk-only. Headless also passes `--no-plan`. |
| **Remote / phone** | Same stored `permissionMode` as the PC (Full access by default). Ignore `permissionMode` on the phone JSON body. |

Persist as `permissionMode` in `~/.grok-desktop/config.json`. Do not take a permission mode from remote JSON.

**Honest limit:** a hostile repo can still inject via README / issues / images. Full vs Safer + first-seen warning shrink blast radius. They do **not** delete the agent problem.

### Electron chrome / CSP

- **CSP** in `renderer/index.html` `<head>`: `default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self'; base-uri 'self'; form-action 'self'`. Keep the critical inline `<style>`; no `unsafe-inline` scripts. Audio worklet: `renderer/pcm-tap-worklet.js`. TTS audio uses blob URLs (`media-src`).
- **`openExternal` / context-menu “Open link”:** only `http:` and `https:` (`server/externalUrl.js` → `isSafeExternalUrl`). Deny `file:`, `javascript:`, `data:`, custom protocols.
- **`will-navigate` / `will-redirect`:** only the API origin (`http://127.0.0.1:<port>` / `localhost`). If the API is not up yet, deny navigation away from the current URL. Always `{ action: "deny" }` for in-window popups.

### Image attachments

- **+** button left of the message box; also **paste** and **drag-and-drop** onto the composer.
- Previews above the input; × removes an attachment (max 8).
- Client re-encodes to **JPEG** (~1280px max edge) before upload.
- Server saves under `~/.grok-desktop/uploads/`, then runs Grok with a normal `-p` prompt that includes absolute image paths so the model can use **`read_file` vision** (do **not** rely on `--prompt-json` for large images on Windows/Electron — it was unreliable).
- Status bar updates during image turns (launching → running → tool/thinking → writing). Client heartbeat + 45s no-output watchdog if Grok stalls.
- Optional debug log: `~/.grok-desktop/debug.log`.
- **Generated images / video:** `image_gen`, `image_edit`, `image_to_video`, and `reference_to_video` save under the session folder (`images/1.jpg`, `videos/1.mp4`). The chat shows those files inline. Serve only via `GET /api/sessions/:id/media/…` (session-relative `images/` / `videos/` only).

### Voice dictation

Claude Desktop–style **mic** next to Send. Click to record, click again to stop. Words appear in the composer **while you talk**. Esc cancels. Does **not** auto-send.

| | |
|--|--|
| **Live** | `wss://api.x.ai/v1/stt` with `interim_results`, `smart_turn=0.7`, `endpointing=400`. Assemble with `is_final` / `speech_final` (`applyLiveTranscript`); fold restated `speech_final`s after a pause so the same sentence is not concatenated twice. |
| **Fallback** | If the live stream returns nothing, batch `POST /api/stt` still transcribes the clip |
| **Auth** | Same `~/.grok/auth.json` access key as billing (`getAccountAccessKey`), or `XAI_API_KEY`. Never expose the key to the client. |
| **Audio** | Live: 16 kHz PCM16 chunks (~100 ms). Skip near-silent frames so endpointing does not re-commit the same sentence. Phone file fallback: Voice Memo / audio file via `POST /api/stt`. Do not persist clips. |
| **Desktop** | Electron must allow `media` / microphone and `speaker-selection` for the API origin (`electron/main.js` → `installMediaPermissions`) |
| **Phone** | Prefer the **HTTPS** phone URL (`https://*.ts.net`, free Tailscale/Let’s Encrypt). Then the live mic works in Chrome/Safari, including “desktop site” / home-screen mode. On plain `http://100.x` the browser will not open the mic; the button falls back to a file picker. |

Max clip ~3 minutes / 8 MB. Empty transcript → “Didn’t catch that”.

Server: `server/speechToText.js` (`createLiveTranscriber`). UI: `renderer/app.js` + composer mic in `index.html`.

### Voice mode (desktop)

Orb **left of the mic**. Desktop only (hidden on phone). Default **off**, not remembered across relaunch.

When on:

- Click-to-talk **auto-sends** (Voice off still fills the composer only).
- Grok **speaks** planning replies (via `POST /api/tts` — proxied; key never hits the client). Voice, speed, microphone, and speakers live under the DC account menu **⚙ Settings** (Altair is the Jarvis-like pick). The cog panel is settings-only — appearance and switch-account stay on the main account menu.
- Voice/speed are stored in `~/.grok-desktop/config.json` as `ttsVoice` / `ttsSpeed`. Mic/speaker default to the Windows (OS) devices; a picked device is stored locally in the renderer.
- Planning turns spawn with `--tools` allowlist (`read_file,list_dir,grep,web_search,todo_write`) plus `--no-subagents`, `--sandbox read-only`, and `--no-plan`. Typed Enter while Voice is on is also a planning turn.
- Saying *go ahead / build it / make it so / …* shows an app **Build this now?** card. Confirm mints a loopback-only one-time arm token (`POST /api/voice/arm`) and starts a **new** full-access `grok -p` on the **same session**. Do not continue the planning process via ACP.
- During that build: mute TTS, light tool beeps, then speak a short recap (`SPEAK:` or first sentences).
- Remote/phone cannot arm a build. `voiceTurn: "build"` without a valid arm is rejected.

**Honest limit:** this is not a sandbox against a hostile repo. Same as Access control.

### Slash commands (app-handled)

Typing `/` in an empty composer opens a command menu (filter as you type; ↑/↓, Tab/Enter, Esc). `/new` starts a new draft; `/clear` wipes the open session in place.

| Command | Behavior |
|---------|----------|
| `/clear` | Wipes the **current** session’s conversation and tool context on disk. Same session id and folder; the next message starts with no prior context. If nothing is open, same as `/new`. |
| `/new` | Starts a **new** draft session (same folder). |
| `/btw [message]` | Opens a **side chat** in a new window (Electron) or browser tab. Forks the current session so the aside has context, without interrupting the main turn. |
| `/imagine [prompt]` | Fills a generate-image prompt (or sends one if a description is included). |
| `/export` | Downloads the open chat as Markdown. |
| `/help` | Reopens the command menu. |

Other TUI slash commands (`/compact`, `/theme`, `/plan`, …) are **not** implemented in the desktop app; they would only be sent as plain text if typed.

### In-chat questions

When Grok calls `ask_user_question`, the chat shows a **choice card** (not a tool chip): option buttons, Other…, and a stepper if there are several questions. Headless `grok -p` is **parked** as soon as the question is live so Grok does not keep guessing. Tapping an answer continues the **same turn** over `grok agent stdio` (`x.ai/ask_user_question`). If that channel is gone, the app falls back to a same-session follow-up (`<user_answers>` block). Phone and desktop share the card. Reopening the session shows what was asked and what you picked.

### Copy transcript text

- Highlight text in the chat and **Ctrl+C** / **Cmd+C** (or right-click **Copy** on desktop).
- A plain click in the transcript still focuses the composer; a drag-select does **not**, so the highlight stays copyable.
- Desktop: Electron Edit menu + native context menu (copy/cut/paste in the composer too).

### In-app updates (GitHub)

If this folder is a git checkout of the app, the sidebar footer can show **Update available** under the account/status row when `origin/main` is ahead.

| | |
|--|--|
| **Check** | `GET /api/update` — `git fetch origin` at most every **30 minutes** (startup + interval + window focus all share that cap). Only show **Update available** when **disk HEAD** is behind `origin/main`. |
| **Confirm** | Button opens a modal with the incoming commit subject(s) |
| **Apply** | `POST /api/update` — `git pull --ff-only`, `npm install` only if `package.json` / lockfile changed, then Electron `app.relaunch()` |
| **Hidden when** | Not a git checkout, git missing, already current, or local branch has diverged / is ahead |
| **Phone** | Can see **Update available** (`GET`). Apply (`POST /api/update`) is PC-only — update and restart on the desktop, then reload Safari |

Do not force-push, reset, or stash local work. If the fast-forward is blocked, show git’s error.

Server: `server/appUpdate.js`. Restart hook: `electron/main.js` → `onAppRestart`.

### Remote (phone)

- Same `renderer/` as desktop. Auth: loopback open. Remote: `?token=` is a **one-time Safari bootstrap**; the server sets an **HttpOnly SameSite=Strict cookie**. The client strips the query from the address bar and does **not** store the token in localStorage. API fetches do **not** put the token in the query string (cookie only).
- `GET /api/health` does **not** return the raw token. `GET /api/remote` returns the copyable phone URL **only on loopback**.
- 📱 **Rotate phone access** (PC modal) mints a new token; existing phone tabs need the new URL.
- Default bind is `127.0.0.1` plus the Tailscale `100.x` address — **not** `0.0.0.0`. LAN is opt-in via 📱 **Allow LAN (trusted network)** (or `GROK_DESKTOP_ALLOW_LAN=1` / `GROK_DESKTOP_HOST=0.0.0.0`).
- **Phone HTTPS (free):** if the tailnet has HTTPS Certificates enabled, the app runs `tailscale cert` and serves TLS on the Tailscale socket **even when Allow LAN is on** (LAN stays HTTP on the Wi-Fi address; 0.0.0.0 is not used in that case so Windows can bind both). The copyable phone URL is `https://<machine>.<tailnet>.ts.net:<port>/?token=…`. `POST /api/remote/rotate` must return that same HTTPS URL (`currentRemoteInfo`), not a freshly built HTTP-only object. Cert files live in `~/.grok-desktop/certs/` (never commit). If HTTPS is not enabled on the tailnet, the URL stays `http://100.x` and the mic falls back to a Voice Memo / file picker.
- Phone cannot `POST /api/update` or start/cancel OAuth (`POST /api/auth/login`). Finish sign-in and apply updates on the PC, then reload Safari / Recheck.
- Mobile: model/effort in composer; folder via **New → project picker** (known project folders or last desktop folder — not a free-form `C:\` path); images via phone file picker / photos.

### Startup setup gate (CLI install + Grok sign-in)

**Why it exists:** Someone else who pulls this repo must use **their** Grok account. Without this gate the app used to fail silently when `grok` was missing or `~/.grok/auth.json` was absent.

**On boot** (`renderer/app.js` → `checkSetupAndBoot`):

1. Call **`GET /api/setup`** (server: `getSetupStatus()` in `grokService.js`).
2. If not ready, show full-screen **`#setup-gate`** (in `renderer/index.html`) over the app — do **not** load chat as if everything is fine.
3. If ready, hide the gate and continue normal boot (models, sessions, empty draft).

| Check | Ready condition | UI if failing |
|-------|-----------------|---------------|
| **Grok CLI installed?** | Binary found via `GROK_BIN`, `~/.grok/bin/grok(.exe)`, `~/.grok/bin/agent-host(.exe)`, `~/.local/bin/grok`, or PATH | **Install Grok CLI** — official unified install command (Windows PowerShell / Unix curl), copy button, docs link (`https://x.ai/cli`), **Recheck** |
| **Signed in?** | `~/.grok/auth.json` present, parseable, and has a credential this CLI will use (`key` and/or `refresh_token`). Grok Build 2 ignores a legacy `auth.x.ai` login until `grok login` writes a unified session (or `XAI_API_KEY` is set). | **Sign in with Grok** — primary button runs login |

**Never return tokens** from auth APIs (no `key`, no `refresh_token` in JSON to the client). Only safe fields: `present`, `valid`, `reason`, `email`, `userId`.

#### Sign in with Grok (OAuth)

| Step | What happens |
|------|----------------|
| User clicks **Sign in with Grok** | Client `POST /api/auth/login` with `{ "oauth": true }` |
| Server | Spawns **`grok login --oauth`** (same browser OAuth flow as the CLI) |
| UI | Shows “complete sign-in in the browser…”, polls **`GET /api/setup`** every ~1.5s |
| Success | `auth.json` becomes valid → gate hides → app unlocks |
| Cancel | `POST /api/auth/login/cancel` kills the login process |
| Phone / remote | Cannot start OAuth (`POST /api/auth/login` is loopback-only). Finish sign-in on the PC, then Recheck (`GET /api/setup`) on the phone |

Related endpoints:

| Method | Path | Role |
|--------|------|------|
| `GET` | `/api/setup` | Full readiness: `ready`, `installed`, `grokBin`, `grokVersion`, `auth`, `login`, `install` commands |
| `GET` | `/api/health` | Includes `ready`, `installed`, `grokVersion`, `authenticated`, `authEmail` (plus remote info). Does **not** return the raw phone token. |
| `POST` | `/api/auth/login` | Start `grok login --oauth` |
| `GET` | `/api/auth/login` | Login process status (`running`, exit code, log tail) |
| `POST` | `/api/auth/login/cancel` | Stop in-flight login |

**Do not remove** this gate or replace it with a silent health check. Chat send is also blocked until `state.setupReady` is true.

**After CLI install mid-session:** user hits **Recheck** (server re-resolves binary via `refreshGrokBinary()`).

---

## How to start the app

**Preferred (user-facing):** double-click in Explorer / Finder:

| File | Notes |
|------|--------|
| `Start Grok Desktop.vbs` | Windows: opens Electron with no console (usual daily launch) |
| `Start Grok Desktop.app` | macOS: same idea (no Terminal). First run opens the `.command` if Electron is not installed yet |
| `Start Grok Desktop.bat` | Windows: same app; keeps a console if startup fails |
| `Start Grok Desktop.command` | macOS: same app; Terminal stays open if startup fails |

Both load **current files on disk** — no rebuild step after code edits. Quit the running app and relaunch to pick up changes to `electron/`, `server/`, or `renderer/`. Shared macOS logic: `scripts/start-macos.sh` (Finder PATH, `npm install`, Electron).

**macOS notes:** `npm install` must run **on the Mac** (do not copy a Windows `node_modules`). If Finder refuses the `.app` / `.command` (unsigned git checkout), right-click → **Open**. Do not remove these launchers in favor of `npm start` only.

**Dev / CLI:**

```powershell
cd C:\Dev\GrokDesktop
npm.cmd install          # first time only (or after package.json changes)
npm.cmd start            # electron .
# or server only:
npm.cmd run server       # node server/index.js → http://127.0.0.1:3847
```

**Requirements:** Node 18+. Grok CLI + sign-in are checked at startup (see **Startup setup gate** above). Fresh clones: user installs CLI and/or clicks **Sign in with Grok** — no shared account secrets in the repo.

**Config / remote:** `~/.grok-desktop/config.json` (token, host, port, `allowLan`, `permissionMode`, `seenFolders`, last desktop cwd). Default bind is `127.0.0.1` + Tailscale `100.x` (not `0.0.0.0`). Phone URL = `https://<machine>.<tailnet>.ts.net:<port>/?token=…` when a free Tailscale cert is available, otherwise `http://<tailscale-ip>:<port>/?token=…`. Auth: loopback open; remote `?token=` is a one-time Safari bootstrap, then an HttpOnly SameSite=Strict cookie (`Secure` on HTTPS). API fetches do not put the token in the query string and do not keep it in localStorage.

**Local data (user machine, not in repo):**

| Path | Purpose |
|------|---------|
| `~/.grok/sessions/` | Real Grok session store (shared with CLI) |
| `~/.grok/auth.json` | Grok OAuth / account credentials (**never commit**; each user signs in locally) |
| `~/.grok-desktop/config.json` | Desktop bind host/port/token/`allowLan`/`permissionMode`/`seenFolders` |
| `~/.grok-desktop/certs/` | Tailscale HTTPS cert + key for the phone URL (**never commit**) |
| `~/.grok-desktop/uploads/` | Attached images saved for the current machine |
| `~/.grok-desktop/debug.log` | Optional spawn/stream debug lines |

---

## Codebase map

```
GrokDesktop/
├── AGENTS.md               ← this file (read first for app work)
├── package.json            ← electron app entry: electron/main.js
├── package-lock.json       ← leave in repo; do not touch or nag about it
├── Start Grok Desktop.vbs  ← Windows double-click launcher (no console)
├── Start Grok Desktop.bat  ← Windows double-click launcher (errors visible)
├── Start Grok Desktop.app  ← macOS double-click launcher (no Terminal)
├── Start Grok Desktop.command ← macOS double-click launcher (errors visible)
├── scripts/start-macos.sh  ← shared macOS start (PATH / npm / Electron)
├── README.md               ← longer human docs (remote, env vars)
├── screenshots/            ← e.g. mobileview.png
│
├── electron/
│   ├── main.js             ← BrowserWindow + HTTP API + pick-folder IPC + copy/edit menu + nav lock
│   └── preload.js          ← grokDesktop.isElectron / getApiInfo / pickFolder
│
├── server/
│   ├── index.js            ← standalone server entry (no Electron)
│   ├── httpApi.js          ← REST + SSE chat + static UI + token/cookie auth + /api/setup + /api/auth/login + /api/stt + /api/tts + /api/voice/arm
│   ├── grokService.js      ← sessions, models, spawn grok -p, image save, setup/auth/login
│   ├── sessionQuestions.js ← parse ask_user_question + user_answers
│   ├── grokAcp.js          ← ACP stdio client for mid-turn answers
│   ├── speechToText.js     ← Grok STT (POST /v1/stt) using CLI auth or XAI_API_KEY
│   ├── textToSpeech.js     ← Grok TTS (POST /v1/tts) proxied; Rex
│   ├── voiceGate.js        ← Voice-mode allowlist, prompt wrappers, arm tokens
│   ├── appUpdate.js        ← git fetch (30 min) + pull / npm install / restart
│   ├── remoteAccess.js     ← config, token, Tailscale IP, phone URL
│   └── externalUrl.js      ← http(s)-only openExternal; API-origin navigation
│
└── renderer/               ← same UI for desktop window + phone browser
    ├── index.html          ← CSP meta, setup gate, composer, folder control, attach UI, modals
    ├── styles.css          ← desktop + mobile chat layout + setup gate
    ├── app.js              ← setup gate boot, sessions, SSE, folder/images, voice dictation, Voice mode, question cards
    └── voice-orb.js        ← Voice-mode canvas blob (no deps)
```

### Data flow (short)

```
UI (Electron or Safari)
  → GET /api/setup  (CLI installed? auth.json valid?)
  → if not ready: setup gate (Install CLI / Sign in with Grok)
  → POST /api/auth/login → spawn grok login --oauth  (browser on host PC)
  → when ready:
       HTTP/SSE  server/httpApi.js
       → (optional) save images → ~/.grok-desktop/uploads/
       → (optional) live STT: start/live/audio/stop → Grok streaming STT → fill composer as you speak
       → spawn     grok --no-auto-update --prompt-file … --output-format streaming-json [--resume id]
                   (+ image paths embedded in -p text when attachments present)
       → sessions  ~/.grok/sessions/<cwd>/<id>/
```

### Touch these first when…

| Goal | Primary files |
|------|----------------|
| UI look / mobile layout | `renderer/styles.css`, `renderer/index.html`, `renderer/app.js` |
| Chat / sessions / streaming | `server/grokService.js`, `server/httpApi.js`, `renderer/app.js` |
| **In-chat questions** | `server/sessionQuestions.js`, `server/grokAcp.js`, `server/grokService.js`, `renderer/app.js` + `styles.css` |
| **Setup gate / install / sign-in** | `server/grokService.js` (`getSetupStatus`, `startGrokLogin`), `server/httpApi.js`, `renderer/app.js`, `renderer/index.html`, `renderer/styles.css` |
| Folder picker (native dialog) | `electron/main.js`, `electron/preload.js`, `renderer/app.js` |
| Access control / first-seen folder | `server/grokService.js` (`buildArgs`), `server/remoteAccess.js`, composer in `renderer/` |
| External links / CSP / will-navigate | `server/externalUrl.js`, `electron/main.js` (`attachCommonWindowHandlers`), `renderer/index.html` `<head>` |
| Images / attachments | `renderer/app.js`, `server/httpApi.js`, `server/grokService.js` |
| Voice dictation | `server/speechToText.js`, `server/httpApi.js` (`POST /api/stt`), `renderer/app.js` + mic in `index.html` / `styles.css`, `electron/main.js` (`installMediaPermissions`) |
| **Voice mode** | `renderer/voice-orb.js`, `server/voiceGate.js`, `server/textToSpeech.js`, `server/httpApi.js` (`POST /api/voice/arm`, `POST /api/tts`), `renderer/app.js` + orb in `index.html` / `styles.css` |
| Mobile new-session projects | `renderer/app.js`, `renderer/index.html` (folder-picker modal) |
| Tailscale / token / bind | `server/remoteAccess.js`, `electron/main.js`, `server/httpApi.js` |
| Launch / window startup | `electron/main.js`, `Start Grok Desktop.*`, `scripts/start-macos.sh` |
| **Copy chat text (Ctrl+C)** | `electron/main.js` (Edit menu + context menu), `renderer/app.js`, `renderer/styles.css` |
| **In-app GitHub update** | `server/appUpdate.js`, `server/httpApi.js`, `electron/main.js`, `renderer/app.js` + `index.html` + `styles.css` |
| First-time deps | `package.json` only if needed; prefer existing electron install |

---

## Conventions for agents

1. **Read this file first** on fresh sessions about this app.
2. Keep the stack simple: Electron shell + Node HTTP + vanilla renderer (no React rewrite unless asked).
3. Preserve double-click launchers (Windows `.vbs`/`.bat`, macOS `.app`/`.command`); don’t force the user into raw npm for daily use.
4. Mobile and desktop share `renderer/` — fix auth/CSS so remote assets work (HttpOnly cookie after the one-time `?token=` bootstrap).
5. Don’t commit secrets; desktop token lives in `~/.grok-desktop/config.json`; **never** commit `~/.grok/auth.json` or API keys.
6. **Images:** save to disk + pass paths via `-p` (vision through tools). Avoid large `--prompt-json` base64 on Windows/Electron.
7. **Folder change = new chat** when cwd differs from the active session — don’t silently resume the old session in a new directory.
8. **Keep the setup gate** (install CLI / Sign in with Grok). Don’t reintroduce silent CLI/auth failures for fresh clones.
9. **Main repo** is https://github.com/dcasselwork123/grokdesktopapp — push decent-sized work to `origin/main`; **ask before pushing small changes.** Never force-push.
10. **`package-lock.json`:** leave it in the repo and **leave it alone**. Do not delete it, restore it, “clean up” uuid/deps noise, or flag local lockfile diffs to the user unless they explicitly asked.

)
