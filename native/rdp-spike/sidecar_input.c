#include "sidecar_input.h"

#include <ctype.h>
#include <stdlib.h>
#include <string.h>

/* MS-RDPEDISP monitor bounds. */
#define DESKTOP_MIN 200
#define DESKTOP_MAX 8192
#define SCALE_MIN 100
#define SCALE_MAX 500

/* Reads " <int>" at *cursor and advances past it. */
static bool next_int(const char** cursor, int64_t min, int64_t max, int64_t* out)
{
	const char* p = *cursor;
	if (*p++ != ' ' || !(isdigit((unsigned char)*p) || *p == '-'))
		return false;
	char* end = NULL;
	const long long v = strtoll(p, &end, 10);
	if (end == p || v < min || v > max)
		return false;
	*out = v;
	*cursor = end;
	return true;
}

static bool at_line_end(const char* p)
{
	return *p == '\n' || *p == '\0';
}

uint32_t sidecar_device_scale(uint32_t desktopScale)
{
	if (desktopScale >= 180)
		return 180;
	return desktopScale >= 140 ? 140 : 100;
}

SidecarLine sidecar_parse_line(const char* line)
{
	const SidecarLine invalid = { SIDECAR_LINE_INVALID, { SIDECAR_EV_MOVE, 0, 0, 0, false }, 0, 0 };
	SidecarLine out = invalid;
	int64_t a = 0;
	int64_t b = 0;
	int64_t c = 0;
	if (strlen(line) < 4)
		return invalid;
	const char* p = line + 2;
	InputEvent* ev = &out.event;
#define VERB(s) (line[0] == (s)[0] && line[1] == (s)[1])

	if (VERB("ak"))
	{
		if (!next_int(&p, 1, UINT32_MAX, &a) || !at_line_end(p))
			return invalid;
		out.kind = SIDECAR_LINE_ACK;
		out.a = (uint32_t)a;
		return out;
	}
	if (VERB("ca"))
	{
		if (!next_int(&p, 1, UINT32_MAX, &a) || !next_int(&p, 0, 1, &b) || !at_line_end(p))
			return invalid;
		out.kind = SIDECAR_LINE_CERT;
		out.a = (uint32_t)a;
		out.b = (uint32_t)b;
		return out;
	}

	out.kind = SIDECAR_LINE_EVENT;
	if (VERB("mv"))
	{
		if (!next_int(&p, 0, UINT16_MAX, &a) || !next_int(&p, 0, UINT16_MAX, &b))
			return invalid;
		ev->type = SIDECAR_EV_MOVE;
	}
	else if (VERB("md") || VERB("mu"))
	{
		if (!next_int(&p, 0, UINT16_MAX, &a) || !next_int(&p, 0, UINT16_MAX, &b) ||
		    !next_int(&p, 0, 4, &c))
			return invalid;
		ev->type = SIDECAR_EV_BUTTON;
		ev->down = line[1] == 'd';
	}
	else if (VERB("mw"))
	{
		if (!next_int(&p, 0, UINT16_MAX, &a) || !next_int(&p, 0, UINT16_MAX, &b) ||
		    !next_int(&p, -255, 255, &c))
			return invalid;
		ev->type = SIDECAR_EV_WHEEL;
	}
	else if (VERB("kd") || VERB("ku"))
	{
		if (!next_int(&p, 0, 255, &a) || !next_int(&p, 0, 1, &b))
			return invalid;
		ev->type = SIDECAR_EV_KEY;
		ev->down = line[1] == 'd';
	}
	else if (VERB("uc"))
	{
		if (!next_int(&p, 0, 1, &b) || !next_int(&p, 0, UINT16_MAX, &a))
			return invalid;
		ev->type = SIDECAR_EV_UNICODE;
		ev->down = b == 1;
		b = 0;
	}
	else if (VERB("ks"))
	{
		if (!next_int(&p, 0, 7, &a))
			return invalid;
		ev->type = SIDECAR_EV_LOCKS;
	}
	else if (VERB("rs"))
	{
		if (!next_int(&p, DESKTOP_MIN, DESKTOP_MAX, &a) ||
		    !next_int(&p, DESKTOP_MIN, DESKTOP_MAX, &b) || !next_int(&p, SCALE_MIN, SCALE_MAX, &c))
			return invalid;
		a &= ~1; /* the protocol wants an even width */
		ev->type = SIDECAR_EV_RESIZE;
	}
	else
	{
		return invalid;
	}
#undef VERB
	if (!at_line_end(p))
		return invalid;
	ev->x = (uint16_t)a;
	ev->y = (uint16_t)b;
	ev->value = (int16_t)c;
	return out;
}

static bool grow(SidecarInputQueue* queue)
{
	const size_t cap = queue->cap ? queue->cap * 2 : 256;
	InputEvent* items = malloc(cap * sizeof(*items));
	if (!items)
		return false;
	for (size_t i = 0; i < queue->count; i++)
		items[i] = queue->items[(queue->head + i) % queue->cap];
	free(queue->items);
	queue->items = items;
	queue->cap = cap;
	queue->head = 0;
	return true;
}

bool sidecar_input_push(SidecarInputQueue* queue, const InputEvent* event)
{
	if (queue->count > 0 && (event->type == SIDECAR_EV_MOVE || event->type == SIDECAR_EV_RESIZE))
	{
		InputEvent* last = &queue->items[(queue->head + queue->count - 1) % queue->cap];
		if (last->type == event->type)
		{
			*last = *event;
			return true;
		}
	}
	if (queue->count >= INPUT_QUEUE_MAX || (queue->count == queue->cap && !grow(queue)))
		return false;
	queue->items[(queue->head + queue->count++) % queue->cap] = *event;
	return true;
}

bool sidecar_input_pop(SidecarInputQueue* queue, InputEvent* event)
{
	if (queue->count == 0)
		return false;
	*event = queue->items[queue->head];
	queue->head = (queue->head + 1) % queue->cap;
	queue->count--;
	return true;
}

void sidecar_input_free(SidecarInputQueue* queue)
{
	free(queue->items);
	memset(queue, 0, sizeof(*queue));
}
