/*
 * Everything that goes to stdout goes through this writer thread, so a pipe the
 * app is slow to read never holds up the main thread (and with it the input).
 *
 * Small messages (pointer, clipboard, certificate question) queue up and always
 * go before the next frame. There is a single frame slot: the main thread fills
 * it only when it is free, from whatever has changed on screen by then.
 */
#ifndef NOXED_RDP_SIDECAR_WRITER_H
#define NOXED_RDP_SIDECAR_WRITER_H

#include <winpr/synch.h>
#include <winpr/wtypes.h>

typedef struct s_writer_message WriterMessage;

typedef struct
{
	CRITICAL_SECTION lock;
	HANDLE work;     /* something to write (manual-reset, see SidecarShared.wake) */
	HANDLE progress; /* the main loop's wake event: a slot came free, or stdout failed */

	/* lock */
	WriterMessage* first;
	WriterMessage* last;
	size_t queued;   /* messages not fully written yet */
	BOOL frameReady; /* `frame` belongs to the writer until this clears */
	BOOL failed;     /* stdout is gone */

	/* Whoever owns the frame slot (see frameReady) */
	BYTE* frame;
	size_t frameCap;
	size_t frameLen;
} SidecarWriter;

BOOL sidecar_writer_start(SidecarWriter* writer, HANDLE progress);

/* Queues header + body as one message. The data is copied. */
BOOL sidecar_writer_send(SidecarWriter* writer, const BYTE* header, size_t headerLen,
                         const BYTE* body, size_t bodyLen);
BOOL sidecar_writer_failed(SidecarWriter* writer);
/* No small message is waiting. */
BOOL sidecar_writer_idle(SidecarWriter* writer);

/* The frame buffer, at least `len` bytes, or NULL while the previous frame is
 * still being written (or out of memory). */
BYTE* sidecar_writer_frame_buffer(SidecarWriter* writer, size_t len);
BOOL sidecar_writer_frame_free(SidecarWriter* writer);
void sidecar_writer_send_frame(SidecarWriter* writer, size_t len);

/* Waits until everything is written, stdout failed, or the time is up. */
void sidecar_writer_drain(SidecarWriter* writer, DWORD timeoutMs);

#endif
