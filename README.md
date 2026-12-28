<p align="center">
  <img src="logo.svg" width="96" alt="noxed logo" />
</p>

<h1 align="center">noxed</h1>

<p align="center">
  SSH, SFTP, RDP, databases, Redis, Docker, and Kubernetes — one free desktop app
  for macOS, Windows, and Linux.
</p>

<p align="center">
  <a href="https://noxed.app"><b>noxed.app</b></a> ·
  <a href="https://noxed.app/download">Download</a> ·
  <a href="https://noxed.app/getting-started">Getting started</a> ·
  <a href="https://noxed.app/security">Security</a>
</p>

<p align="center">
  <a href="https://github.com/Meanski/noxed/actions/workflows/ci.yml"><img src="https://github.com/Meanski/noxed/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="docs/badges/quality_gate.svg" alt="Quality gate" />
  <img src="docs/badges/coverage.svg" alt="Coverage" />
  <img src="docs/badges/maintainability.svg" alt="Maintainability" />
  <img src="docs/badges/reliability.svg" alt="Reliability" />
  <img src="docs/badges/security.svg" alt="Security" />
  <img src="docs/badges/loc.svg" alt="Lines of code" />
</p>

noxed is a connection manager for people who live in terminals. Open an SSH
session with live CPU/memory metrics in the header, browse the same server
over SFTP in a side drawer, edit rows in Postgres, MySQL, SQL Server, SQLite
or MongoDB, inspect Redis keys, remote into a Windows box over RDP, and watch
a Kubernetes cluster — all in tabs of a single window. It's free, open source,
and keeps every credential in your OS keychain.

I built noxed because I wanted this product to exist. Yes, big chunks of it were built
with AI assistance, and that is intentional: the goal is a useful, inspectable
tool, not the golden standard when it comes to software development. If you want to improve it, patches are welcome.

<p align="center">
  <img src="docs/screenshot.png" width="820" alt="noxed — an SSH session with live CPU/memory metrics in the header, the connection sidebar, and tabs for a database, a Kubernetes cluster, and SFTP" />
</p>

## Features

**SSH terminal**
- Tabbed sessions with per-host color coding, favorites, and project groups
- Split panes — up to four terminals in one tab, with keystroke broadcast
- Jump hosts (ProxyJump): reach servers behind a bastion, chained automatically
- Live CPU, memory, disk, and load metrics streamed over the existing connection
- Scrollback search (`Cmd+F`), configurable themes, fonts, and cursor styles
- Session logging: record terminal output (never your keystrokes) to `~/Documents/noxed-logs`, per connection or by default
- Command snippets (global or per-host), and a confirmation before multi-line pastes
- Import hosts straight from `~/.ssh/config`, ProxyJump included
- Quick connect to `user@host` without saving anything first
- Host key verification against your `known_hosts`, with a prompt for new or changed keys
- Two-factor and other keyboard-interactive logins: noxed asks you for the code, once per sign-in, never retrying on its own
- Opt-in SSH agent forwarding, including Windows' OpenSSH agent
- Local terminal tabs alongside your remote ones

**Tunnels**
- Local and remote port forwarding plus a SOCKS5 proxy, over any saved connection
- Saved tunnel definitions with one-click start/stop and live status in the status bar

**Fleet tools**
- Mission-control dashboard: reachability, CPU sparklines, memory, disk, load,
  and uptime for every server, with alerts when CPU pins or a disk fills up
- Multi-host command runner: run one command across selected servers and
  compare outputs and exit codes side by side

**Docker — no agent required**
- Containers, images, live CPU/memory stats, and streaming logs on any host
  with the docker CLI, all over the plain SSH connection
- Start, stop, restart, and remove containers from the dashboard

**SFTP**
- Standalone browser or a drawer attached to an SSH session
- Upload, download, rename, chmod, and inline editing with CodeMirror

**RDP**
- Remote desktop to Windows machines in a tab, with keyboard and mouse input,
  through a self-contained FreeRDP sidecar (macOS and Windows; nothing extra to install)
- The remote desktop resizes with the tab, and copied text syncs both ways

**Databases & Redis**
- PostgreSQL, MySQL, MariaDB, SQL Server, and SQLite: schema browser, query editor with history,
  saved queries, and EXPLAIN
- Edit, insert, and delete rows (keyed on the real primary key), an ER diagram
  of tables and foreign keys, export to CSV, JSON, or SQL, and CSV import in
  one transaction
- MongoDB: collection explorer with document editing
- Redis: key browser, value inspector, TTLs, and a guarded command line
  (destructive commands are blocked)
- Connect any database or Redis through a saved SSH connection (an SSH tunnel
  in the connection's settings, reusing that server's login)

**Kubernetes**
- Multi-context dashboard: workloads, services, config, nodes, and events
- Pod logs (streamed), exec into containers, port forwarding, scale and
  restart deployments

**AI agents, on your terms (MCP)**
- An optional, local-only Model Context Protocol server lets an AI coding agent
  list your connections, run commands, and read files on your servers — and
  nothing happens until you approve each request in noxed
- Off by default, bound to 127.0.0.1, token-protected, and refused while noxed is locked

**Security**
- Credentials live in the OS keychain, never in config files
- Optional lock screen: Touch ID, PIN, or password, with auto-lock
- Sandboxed renderer with context isolation; every IPC handler validates its
  input and the main process treats the UI as untrusted
- SSH keys and kubeconfigs are only readable from allowlisted directories
- Connection backups (export/import) carry settings only, never credentials

## Install

Download a build from [noxed.app/download](https://noxed.app/download) or the
[releases page](https://github.com/Meanski/noxed/releases/latest), or build one
yourself (below). macOS builds are signed and notarized; on Windows the app and its installer
are code-signed, so SmartScreen names the publisher. Installed builds update
themselves from GitHub Releases.

On macOS (Apple Silicon) you can also install with [Homebrew](https://brew.sh):

```sh
brew tap meanski/noxed https://github.com/Meanski/noxed
brew install --cask noxed
```

On Windows you can also install with [Scoop](https://scoop.sh):

```powershell
scoop bucket add noxed https://github.com/Meanski/noxed
scoop install noxed
```

**Linux note:** credentials are stored through `libsecret`, so a keyring
service (GNOME Keyring or KWallet) must be running. On Debian/Ubuntu:
`sudo apt install libsecret-1-0`.

## Building from source

Prerequisites: Node.js 24+ and npm. `npm install` also rebuilds the native
keychain module (keytar) against Electron, so the first install needs network
access and a few extra seconds.

```sh
git clone https://github.com/Meanski/noxed.git
cd noxed
npm install
npm run dist
```

Installers land in `dist/` — a `.dmg` and `.zip` on macOS, an NSIS installer
on Windows, and an AppImage plus `.deb` on Linux. For a quick unpackaged
build to try locally, `npm run pack` produces the bare app in
`dist/<platform>/` without making installers.

## Development

```sh
npm install
npm run dev     # start with hot reload
npm test        # run the test suite (vitest)
npm run build   # production bundle (no installer)
```

The app is Electron with three strictly separated layers:

- `src/main/` — Node.js main process. All SSH/SFTP/K8s/database/keychain
  access lives here, exposed through validated IPC handlers.
- `src/preload/` — the `contextBridge` API surface, nothing else.
- `src/renderer/` — React + Zustand UI. No Node.js access.

See [AGENTS.md](AGENTS.md) for the full conventions used in this codebase.
Those conventions apply whether code is written by hand, with AI assistance,
or through a mix of both.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Cmd+K` | Command palette |
| `Cmd+T` | New connection |
| `Cmd+W` | Close tab |
| `Cmd+F` | Search terminal scrollback |
| `Cmd+1…9` | Jump to tab |
| `Ctrl+Tab` / `Cmd+Shift+[`/`]` | Cycle tabs |

## License

[MIT](LICENSE)
