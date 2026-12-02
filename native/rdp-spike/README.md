# RDP sidecar

The native half of noxed's RDP tab: a small FreeRDP 3 client that runs as a
child process of the app. `src/main/ipc/rdp.ts` spawns it, and it

- streams the desktop to stdout as dirty rectangles (`NXF2` messages), which
  the renderer blits onto a `<canvas>`;
- takes pointer and keyboard input on stdin, one command per line;
- resizes the session to the tab live through the Display Control channel
  (`rs` command) when the server supports it; otherwise the canvas scales;
- syncs text clipboard both ways over cliprdr (`ct` command in, `NXC1`
  messages out), capped at 1 MiB.

The full stdin/stdout protocol is documented at the top of `sidecar.c`.

The folder keeps its original name because the release workflow and
`electron-builder.yml` point at it.

## Files

- `sidecar.c` — connection, frame streaming, stdin reader, main loop
- `sidecar_channels.c` — cliprdr (clipboard) and Display Control (resize)
- `sidecar.h` — state shared between the two
- `spike.c` — the original proof that pixels come out of libfreerdp: connects
  once and writes the first frame to a `.ppm`

## Build

Development build against Homebrew FreeRDP 3 (`brew install freerdp`, plus
`pkg-config`):

```sh
make rdp-sidecar
```

Release builds are self-contained:

- macOS: `./build-freerdp-static.sh && make rdp-sidecar-static` (a trimmed,
  static FreeRDP; it keeps the cliprdr, drdynvc and disp channels)
- Windows: CMake with vcpkg's static FreeRDP, see `CMakeLists.txt`

## Run by hand

```sh
{ printf '%s\n' "$PASSWORD"; cat; } | ./rdp-sidecar <host> <port> <user> [width] [height] > frames.bin
```

The session lasts while stdin stays open (here, until Ctrl+D), and lines
typed after the password are input commands. Status and errors go to stderr;
stdout is binary.

## Not done yet

- Route through `tunnels.ts` for RDP over an SSH tunnel
- An in-app certificate prompt (certificates are accepted for the session and
  their fingerprint logged)
