/*
 * Input commands from the app: the stdin line parser and the queue between the
 * stdin reader thread and the main thread. Plain C with no FreeRDP dependency;
 * the caller does the locking.
 */
#ifndef NOXED_RDP_SIDECAR_INPUT_H
#define NOXED_RDP_SIDECAR_INPUT_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef enum
{
	SIDECAR_EV_MOVE,
	SIDECAR_EV_BUTTON,
	SIDECAR_EV_WHEEL,
	SIDECAR_EV_KEY,
	SIDECAR_EV_UNICODE,
	SIDECAR_EV_LOCKS,
	SIDECAR_EV_RESIZE,
	SIDECAR_EV_CLIPBOARD
} SidecarEventType;

typedef struct
{
	SidecarEventType type;
	uint16_t x;     /* pointer x | scancode | UTF-16 unit | lock flags | width */
	uint16_t y;     /* pointer y | extended flag | height */
	int16_t value;  /* wheel rotation | button index | scale percent */
	bool down;      /* buttons and keys */
} InputEvent;

/* What one stdin line means. */
typedef enum
{
	SIDECAR_LINE_INVALID,
	SIDECAR_LINE_EVENT, /* `event` is filled in */
	SIDECAR_LINE_ACK,   /* `a` = frame number the app has painted */
	SIDECAR_LINE_CERT   /* `a` = question number, `b` = 1 to accept */
} SidecarLineKind;

typedef struct
{
	SidecarLineKind kind;
	InputEvent event;
	uint32_t a;
	uint32_t b;
} SidecarLine;

SidecarLine sidecar_parse_line(const char* line);

/* deviceScaleFactor for a desktop scale: the protocol only allows these three. */
uint32_t sidecar_device_scale(uint32_t desktopScale);

/* Growable FIFO. Consecutive moves (and consecutive resizes) collapse into the
 * newest; nothing else is ever dropped. */
typedef struct
{
	InputEvent* items; /* ring buffer */
	size_t cap;
	size_t head;
	size_t count;
} SidecarInputQueue;

/* The reader stops reading stdin at this depth until the main thread catches
 * up, so a flood can't grow the queue forever. */
#define INPUT_QUEUE_MAX 65536

/* FALSE when the event can't be stored right now (queue full, or out of
 * memory): the caller has to wait and try again, not drop it. */
bool sidecar_input_push(SidecarInputQueue* queue, const InputEvent* event);
bool sidecar_input_pop(SidecarInputQueue* queue, InputEvent* event);
void sidecar_input_free(SidecarInputQueue* queue);

#endif
