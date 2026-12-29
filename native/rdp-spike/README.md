# RDP sidecar

The native half of noxed's RDP tab: a small FreeRDP 3 client that runs as a
child process of the app. `src/main/ipc/rdp.ts` spawns it, and it

- streams what changed on screen to stdout, as frames of dirty rectangles that
  the renderer paints onto a `<canvas>` and acknowledges;
- forwards the server's mouse pointer shapes;
- takes pointer and keyboard input on stdin, one command per line;
- resizes the session to the tab, and sets its scale, live through the Display
  Control channel (`rs` command) when the server supports it; otherwise the
  canvas scales;
- syncs text clipboard both ways over cliprdr, capped at 1 MiB;
- asks the app about the server's certificate before anything is sent to it.

The full stdin/stdout protocol is documented at the top of `sidecar.c`.

## How it stays responsive

- The main thread owns FreeRDP: it sends input first, then handles one server
  message at a time. It never writes to stdout itself.
- The writer thread owns stdout, so a full pipe can't hold up input.
- At most two frames are unacknowledged. Until the app catches up, changes merge
  into one bounded list of rectangles, and the pixels are read from the
  framebuffer only when the next frame goes out. A slow app gets fewer frames,
  never old ones.
- The stdin reader merges consecutive pointer moves and drops nothing else.

A new kind of data (audio, H.264 for the graphics pipeline, drives) gets a new
4-byte magic on stdout and a new verb on stdin. Video would use the same
acknowledged slot as `NXF3`; the small messages already go ahead of frames.

The folder keeps its original name because the release workflow and
`electron-builder.yml` point at it.

## Files

- `sidecar.c` — protocol description, connection, main loop
- `sidecar_stdin.c` — stdin reader thread, input to the session
- `sidecar_writer.c` — writer thread for stdout
- `sidecar_frames.c`, `sidecar_pointer.c` — screen contents and pointer shapes
- `sidecar_cert.c` — the certificate question
- `sidecar_channels.c` — cliprdr (clipboard) and Display Control (resize, scale)
- `sidecar_input.c`, `sidecar_region.c`, `sidecar_pixels.c` — the parts without
  FreeRDP, covered by `sidecar_test.c` (`make test`)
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
{ printf '%s\n' "$PASSWORD"; cat; } | ./rdp-sidecar <host> <port> <user> [width] [height] [scale] > frames.bin
```

The session lasts while stdin stays open (here, until Ctrl+D), and lines typed
after the password are commands: `ca 1 1` accepts the certificate, `ak <n>`
asks for more frames after the first two. Status and errors go to stderr;
stdout is binary.

## Not done yet

- Route through `tunnels.ts` for RDP over an SSH tunnel
