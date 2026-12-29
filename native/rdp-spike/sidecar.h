/*
 * State shared between the sidecar's parts. See sidecar.c for the stdin/stdout
 * protocol.
 *
 * Threads:
 * - The main thread owns every FreeRDP call and the framebuffer.
 * - The writer thread (sidecar_writer.c) owns stdout.
 * - The stdin reader (sidecar_stdin.c) and FreeRDP's channel threads only touch
 *   the fields marked "lock" below, under SidecarShared.lock, then signal
 *   `wake` so the main thread picks the change up.
 */
#ifndef NOXED_RDP_SIDECAR_H
#define NOXED_RDP_SIDECAR_H

#include <freerdp/freerdp.h>
#include <freerdp/client.h>
#include <freerdp/client/cliprdr.h>
#include <freerdp/client/disp.h>
#include <winpr/synch.h>

#include "sidecar_input.h"
#include "sidecar_region.h"
#include "sidecar_writer.h"

/* Clipboard text that crosses the process boundary, in UTF-8 bytes, either
 * way. rdp.ts enforces the same cap. */
#define SIDECAR_CLIPBOARD_MAX_BYTES (1024u * 1024u)

typedef struct
{
	CRITICAL_SECTION lock;
	/* Set whenever a "lock" field changes. Manual-reset, and reset by the main
	 * thread before it looks at those fields: outside Windows WinPR has no
	 * auto-reset events, it makes them manual ones that stay set forever. */
	HANDLE wake;

	/* lock: stdin → main thread */
	SidecarInputQueue input;
	BOOL acceptInput; /* set once connected; earlier input has nowhere to go */
	BOOL eof;
	char* localPending; /* UTF-8 from a "ct" command, not yet announced */
	size_t localPendingLen;
	UINT32 framesAcked;    /* newest frame the app has painted */
	UINT32 certAnswered;   /* newest certificate question that has an answer */
	BOOL certAccepted;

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

typedef enum
{
	SIDECAR_POINTER_DEFAULT = 0,
	SIDECAR_POINTER_HIDDEN = 1,
	SIDECAR_POINTER_SHAPE = 2, /* on stdout: a new shape, with its pixels */
	SIDECAR_POINTER_CACHED = 3 /* on stdout: a shape sent before, by id */
} SidecarPointerKind;

/* Pointer ids are slots the renderer caches by; a slot is reused once FreeRDP
 * drops the pointer in it. The server's own pointer cache is far smaller. */
#define SIDECAR_POINTER_SLOTS 512

struct s_sidecar_pointer;

typedef struct
{
	rdpClientContext common; /* must be first: FreeRDP's client code casts to it */
	SidecarShared shared;
	SidecarWriter writer;

	/* main thread only */
	SidecarRegion dirty;
	UINT32 framesSent;

	SidecarPointerKind pointerKind;
	struct s_sidecar_pointer* pointer; /* the shape in use, if any */
	BOOL pointerChanged;
	BYTE pointerSlots[SIDECAR_POINTER_SLOTS]; /* 1 = in use */

	UINT32 certQuestions;
	BOOL certRefused;

	UINT32 resizeW; /* requested size; 0 = nothing pending */
	UINT32 resizeH;
	UINT32 resizeScale;
	UINT64 lastResizeSent;
	UINT64 dispDeadline; /* when to report that Display Control never came; 0 = reported */
} SidecarContext;

void sidecar_write_u32_le(BYTE* p, UINT32 v);

BOOL sidecar_shared_init(SidecarShared* s);
void sidecar_shared_free(SidecarShared* s);

/* sidecar_stdin.c */
DWORD WINAPI sidecar_stdin_thread(LPVOID arg);
void sidecar_drain_input(SidecarContext* ctx);

/* sidecar_frames.c */
BOOL sidecar_end_paint(rdpContext* context);
BOOL sidecar_desktop_resize(rdpContext* context);
/* Sends what changed on screen, if the app is ready for another frame. */
void sidecar_frame_pump(SidecarContext* ctx);

/* sidecar_pointer.c */
void sidecar_pointer_register(rdpContext* context);
void sidecar_pointer_pump(SidecarContext* ctx);

/* sidecar_cert.c: FreeRDP's VerifyX509Certificate callback. */
int sidecar_verify_certificate(freerdp* instance, const BYTE* pem, size_t length, const char* host,
                               UINT16 port, DWORD flags);

/* sidecar_channels.c */
/* PreConnect hook: subscribes to channel (dis)connect events. */
BOOL sidecar_channels_subscribe(rdpContext* context);
/* Main thread: announce the latest local clipboard text to the server. */
void sidecar_clipboard_announce_local(SidecarContext* ctx);
/* Main thread: pass any pending remote clipboard text to the app. */
void sidecar_clipboard_flush_remote(SidecarContext* ctx);
/* Fills in the size and scale fields of `settings` for the next connect. */
BOOL sidecar_apply_geometry(rdpSettings* settings, UINT32 w, UINT32 h, UINT32 scale);
/* Main thread: tell the app whether the server has Display Control, and send
 * the pending resize if it allows it now. Returns how long to wait before
 * trying again (INFINITE when nothing is due). */
DWORD sidecar_display_pump(SidecarContext* ctx);

#endif
