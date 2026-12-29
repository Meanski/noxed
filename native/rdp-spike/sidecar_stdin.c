/*
 * stdin → session. The reader thread parses each line and queues it; the main
 * thread drains the queue, so FreeRDP's input functions are only ever called
 * from there (its transport is not safe to write from two threads). The reader
 * starts before the connect, because the answer to a certificate question
 * arrives on stdin too. On EOF it just sets `eof` and wakes the main thread,
 * which owns teardown.
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <freerdp/input.h>

#include "sidecar.h"

/* Blocks while the queue is full instead of dropping the event: a lost button
 * or key release leaves it held down in the session. */
static void enqueue(SidecarShared* s, const InputEvent* event)
{
	for (;;)
	{
		EnterCriticalSection(&s->lock);
		const BOOL done = !s->acceptInput || sidecar_input_push(&s->input, event);
		LeaveCriticalSection(&s->lock);
		SetEvent(s->wake);
		if (done)
			return;
		Sleep(5);
	}
}

/* Reads the payload of a "ct <len>" line. Queuing a marker (rather than
 * announcing straight away) keeps it ordered with the keystrokes around it, so
 * a paste chord sent right after reaches the session after the new text.
 * Returns FALSE on EOF. */
static BOOL read_clipboard_text(SidecarShared* s, const char* line)
{
	char* end = NULL;
	const unsigned long len = strtoul(line + 3, &end, 10);
	if (end == line + 3 || *end != '\n')
		return TRUE; /* malformed header: no reliable length to consume */

	char* text = len > 0 && len <= SIDECAR_CLIPBOARD_MAX_BYTES ? malloc(len + 1) : NULL;
	if (!text)
	{
		/* rdp.ts never sends such a length; skip the bytes to stay in sync. */
		for (unsigned long i = 0; i < len; i++)
			if (fgetc(stdin) == EOF)
				return FALSE;
		return TRUE;
	}
	if (fread(text, 1, len, stdin) != len)
	{
		free(text);
		return FALSE;
	}
	text[len] = '\0';

	EnterCriticalSection(&s->lock);
	free(s->localPending);
	s->localPending = text;
	s->localPendingLen = len;
	LeaveCriticalSection(&s->lock);
	const InputEvent marker = { SIDECAR_EV_CLIPBOARD, 0, 0, 0, false };
	enqueue(s, &marker);
	return TRUE;
}

static void handle_line(SidecarShared* s, const char* text)
{
	const SidecarLine line = sidecar_parse_line(text);
	switch (line.kind)
	{
		case SIDECAR_LINE_EVENT:
			enqueue(s, &line.event);
			return;
		case SIDECAR_LINE_ACK:
			EnterCriticalSection(&s->lock);
			s->framesAcked = line.a;
			LeaveCriticalSection(&s->lock);
			break;
		case SIDECAR_LINE_CERT:
			EnterCriticalSection(&s->lock);
			s->certAnswered = line.a;
			s->certAccepted = line.b == 1;
			LeaveCriticalSection(&s->lock);
			break;
		default:
			return;
	}
	SetEvent(s->wake);
}

DWORD WINAPI sidecar_stdin_thread(LPVOID arg)
{
	SidecarShared* s = (SidecarShared*)arg;
	char line[256];
	while (fgets(line, sizeof(line), stdin))
	{
		/* An overlong line arrives in pieces; parsing the tail on its own could
		 * yield a valid-looking command, so drop the whole line instead. */
		if (!strchr(line, '\n'))
		{
			int ch;
			while ((ch = fgetc(stdin)) != EOF && ch != '\n')
				;
			continue;
		}
		if (strncmp(line, "ct ", 3) != 0)
			handle_line(s, line);
		else if (!read_clipboard_text(s, line))
			break;
	}
	/* stdin closed: the parent went away. Let the main thread tear down. */
	EnterCriticalSection(&s->lock);
	s->eof = TRUE;
	LeaveCriticalSection(&s->lock);
	SetEvent(s->wake);
	return 0;
}

/* A signed wheel rotation → PTR_FLAGS_WHEEL plus the 9-bit two's complement the
 * protocol wants: the sign bit is PTR_FLAGS_WHEEL_NEGATIVE. */
static UINT16 wheel_flags(int rotation)
{
	return (UINT16)(PTR_FLAGS_WHEEL | (rotation & (PTR_FLAGS_WHEEL_NEGATIVE | 0xFF)));
}

static void send_button(rdpInput* input, const InputEvent* ev)
{
	static const UINT16 buttons[] = { PTR_FLAGS_BUTTON1, PTR_FLAGS_BUTTON2, PTR_FLAGS_BUTTON3 };
	static const UINT16 extended[] = { PTR_XFLAGS_BUTTON1, PTR_XFLAGS_BUTTON2 };
	if (ev->value < 3)
		freerdp_input_send_mouse_event(
		    input, (UINT16)(buttons[ev->value] | (ev->down ? PTR_FLAGS_DOWN : 0)), ev->x, ev->y);
	else
		freerdp_input_send_extended_mouse_event(
		    input, (UINT16)(extended[ev->value - 3] | (ev->down ? PTR_XFLAGS_DOWN : 0)), ev->x,
		    ev->y);
}

void sidecar_drain_input(SidecarContext* ctx)
{
	SidecarShared* s = &ctx->shared;
	rdpContext* context = &ctx->common.context;
	rdpInput* input = context->input;

	/* While the server re-activates the session (after a resize) FreeRDP
	 * throws input away and reports success. Keep it queued until then: a lost
	 * key or button release would leave it stuck. */
	while (freerdp_is_active_state(context))
	{
		InputEvent ev;
		EnterCriticalSection(&s->lock);
		const BOOL have = sidecar_input_pop(&s->input, &ev);
		LeaveCriticalSection(&s->lock);
		if (!have)
			return;

		const UINT16 press = ev.down ? KBD_FLAGS_DOWN : KBD_FLAGS_RELEASE;
		switch (ev.type)
		{
			case SIDECAR_EV_MOVE:
				freerdp_input_send_mouse_event(input, PTR_FLAGS_MOVE, ev.x, ev.y);
				break;
			case SIDECAR_EV_BUTTON:
				send_button(input, &ev);
				break;
			case SIDECAR_EV_WHEEL:
				freerdp_input_send_mouse_event(input, wheel_flags(ev.value), ev.x, ev.y);
				break;
			case SIDECAR_EV_KEY:
				freerdp_input_send_keyboard_event(
				    input, (UINT16)(press | (ev.y ? KBD_FLAGS_EXTENDED : 0)), (UINT8)ev.x);
				break;
			case SIDECAR_EV_UNICODE:
				freerdp_input_send_unicode_keyboard_event(
				    input, press, ev.x);
				break;
			case SIDECAR_EV_LOCKS:
				freerdp_input_send_synchronize_event(input, ev.x);
				break;
			case SIDECAR_EV_RESIZE:
				ctx->resizeW = ev.x;
				ctx->resizeH = ev.y;
				ctx->resizeScale = (UINT32)ev.value;
				break;
			case SIDECAR_EV_CLIPBOARD:
				sidecar_clipboard_announce_local(ctx);
				break;
		}
	}
}
