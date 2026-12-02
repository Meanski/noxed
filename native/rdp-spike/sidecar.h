/*
 * Shared state between the sidecar's main loop (sidecar.c) and its channel
 * handlers (sidecar_channels.c). See sidecar.c for the stdin/stdout protocol.
 *
 * Threads: the main thread owns every FreeRDP send and every stdout write. The
 * stdin reader thread and FreeRDP's channel threads only touch the fields
 * marked "lock" below, under SidecarShared.lock, then signal `wake` so the main
 * thread picks the change up.
 */
#ifndef NOXED_RDP_SIDECAR_H
#define NOXED_RDP_SIDECAR_H

#include <freerdp/freerdp.h>
#include <freerdp/client.h>
#include <freerdp/client/cliprdr.h>
#include <freerdp/client/disp.h>
#include <winpr/synch.h>

/* Clipboard text that crosses the process boundary, in UTF-8 bytes, either
 * way. rdp.ts enforces the same cap. */
#define SIDECAR_CLIPBOARD_MAX_BYTES (1024u * 1024u)

typedef enum
{
	SIDECAR_EV_POINTER = 0,
	SIDECAR_EV_KEY = 1,
	SIDECAR_EV_UNICODE = 2,
	SIDECAR_EV_RESIZE = 3,
	SIDECAR_EV_CLIPBOARD = 4
} SidecarEventType;

typedef struct
{
	UINT16 type;  /* SidecarEventType */
	UINT16 flags; /* PTR_FLAGS_* or KBD_FLAGS_* */
	UINT16 a;     /* pointer x | scancode | codepoint | resize width */
	UINT16 b;     /* pointer y | resize height */
} InputEvent;

#define INPUT_QUEUE_CAP 2048

typedef struct
{
	CRITICAL_SECTION lock;
	HANDLE wake; /* auto-reset; set whenever a "lock" field changes */

	/* lock: stdin → main thread */
	InputEvent items[INPUT_QUEUE_CAP];
	size_t head;
	size_t tail;
	BOOL eof;
	char* localPending; /* UTF-8 from a "ct" command, not yet announced */
	size_t localPendingLen;

	/* lock: channel threads → main thread / channel threads */
	char* remotePending; /* UTF-8 copied in the session, not yet on stdout */
	size_t remotePendingLen;
	WCHAR* localText; /* UTF-16LE (with terminator) offered to the server */
	size_t localTextBytes;
	BOOL clipReady; /* cliprdr handshake done (MonitorReady answered) */
	BOOL dispReady; /* server sent Display Control caps */
	UINT32 dispMaxArea;
	CliprdrClientContext* cliprdr;
	DispClientContext* disp;
} SidecarShared;

typedef struct
{
	rdpClientContext common; /* must be first: FreeRDP's client code casts to it */
	BYTE* packed;            /* scratch buffer for stride-stripped pixels */
	size_t packedCap;
	SidecarShared shared;

	/* main thread only */
	UINT32 resizeW; /* requested size; 0 = nothing pending */
	UINT32 resizeH;
	UINT64 lastResizeSent;
} SidecarContext;

void sidecar_write_u32_le(BYTE* p, UINT32 v);

BOOL sidecar_shared_init(SidecarShared* s);
void sidecar_shared_free(SidecarShared* s);

/* PreConnect hook: subscribes to channel (dis)connect events. */
BOOL sidecar_channels_subscribe(rdpContext* context);

/* Main thread: announce the latest local clipboard text to the server. */
void sidecar_clipboard_announce_local(SidecarContext* ctx);
/* Main thread: write any pending remote clipboard text to stdout. FALSE when
 * stdout is gone. */
BOOL sidecar_clipboard_flush_remote(SidecarContext* ctx);

/* Main thread: send the pending resize if Display Control allows it now.
 * Returns how long to wait before trying again (INFINITE when nothing is due). */
DWORD sidecar_resize_pump(SidecarContext* ctx);

#endif
