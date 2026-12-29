/*
 * Unit tests for the sidecar's FreeRDP-free parts: `make test`, or ctest after
 * a CMake build.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "sidecar_input.h"
#include "sidecar_pixels.h"
#include "sidecar_region.h"

static int failures = 0;

#define CHECK(cond)                                                    \
	do                                                                 \
	{                                                                  \
		if (!(cond))                                                   \
		{                                                              \
			fprintf(stderr, "%s:%d: %s\n", __FILE__, __LINE__, #cond); \
			failures++;                                                \
		}                                                              \
	} while (0)

/* ---- Changed region ------------------------------------------------------- */

#define DESK 128

static void paint(unsigned char* desk, const SidecarRegion* region)
{
	for (size_t i = 0; i < region->count; i++)
	{
		const SidecarRect* r = &region->rects[i];
		CHECK(r->w > 0 && r->h > 0 && r->x + r->w <= DESK && r->y + r->h <= DESK);
		for (uint32_t y = r->y; y < r->y + r->h; y++)
			memset(desk + (size_t)y * DESK + r->x, 1, r->w);
	}
}

static void region_clips_to_the_desktop(void)
{
	SidecarRegion region = { 0 };
	sidecar_region_add(&region, -10, -5, 30, 20, DESK, DESK);
	CHECK(region.count == 1 && region.rects[0].x == 0 && region.rects[0].y == 0);
	CHECK(region.rects[0].w == 20 && region.rects[0].h == 15);

	sidecar_region_clear(&region);
	sidecar_region_add(&region, DESK, 0, 5, 5, DESK, DESK);
	sidecar_region_add(&region, 0, 0, 0, 5, DESK, DESK);
	sidecar_region_add(&region, 5, 5, -5, 5, DESK, DESK);
	CHECK(region.count == 0);
}

static void region_joins_tiles_and_drops_covered_rects(void)
{
	SidecarRegion region = { 0 };
	for (int32_t y = 0; y < DESK; y += 64)
		for (int32_t x = 0; x < DESK; x += 64)
			sidecar_region_add(&region, x, y, 64, 64, DESK, DESK);
	CHECK(region.count == 1 && region.rects[0].w == DESK && region.rects[0].h == DESK);
	sidecar_region_add(&region, 3, 3, 10, 10, DESK, DESK);
	CHECK(region.count == 1);

	sidecar_region_clear(&region);
	sidecar_region_add(&region, 0, 0, 4, 4, DESK, DESK);
	sidecar_region_add(&region, 100, 100, 4, 4, DESK, DESK);
	CHECK(region.count == 2); /* far apart: not worth the pixels in between */
}

static void region_never_loses_changes(void)
{
	static unsigned char expected[DESK * DESK];
	static unsigned char covered[DESK * DESK];
	srand(7);
	for (int round = 0; round < 200; round++)
	{
		SidecarRegion region = { 0 };
		memset(expected, 0, sizeof(expected));
		memset(covered, 0, sizeof(covered));
		for (int i = 0; i < 300; i++)
		{
			const int32_t x = rand() % DESK;
			const int32_t y = rand() % DESK;
			const int32_t w = 1 + rand() % 12;
			const int32_t h = 1 + rand() % 12;
			sidecar_region_add(&region, x, y, w, h, DESK, DESK);
			CHECK(region.count <= REGION_MAX_RECTS);
			for (int32_t row = y; row < y + h && row < DESK; row++)
				for (int32_t col = x; col < x + w && col < DESK; col++)
					expected[row * DESK + col] = 1;
		}
		/* In several frames, each within its budget. */
		const uint64_t budget = 200 + (uint64_t)(rand() % 5000);
		int frames = 0;
		while (region.count > 0 && frames < 1000)
		{
			SidecarRegion frame;
			sidecar_region_take(&region, &frame, budget);
			uint64_t pixels = 0;
			for (size_t i = 0; i < frame.count; i++)
				pixels += (uint64_t)frame.rects[i].w * frame.rects[i].h;
			CHECK(frame.count > 0 && pixels <= budget);
			paint(covered, &frame);
			frames++;
		}
		CHECK(region.count == 0);
		int missed = 0;
		for (size_t i = 0; i < sizeof(expected); i++)
			missed += expected[i] && !covered[i];
		CHECK(missed == 0);
	}
}

static void region_never_sends_more_than_it_spans(void)
{
	SidecarRegion region = { 0 };
	/* A cross pattern of long overlapping strips. */
	for (int32_t i = 0; i < 30; i++)
	{
		sidecar_region_add(&region, i * 4, 0, 3, DESK, DESK, DESK);
		sidecar_region_add(&region, 0, i * 4, DESK, 3, DESK, DESK);
	}
	SidecarRegion frame;
	sidecar_region_take(&region, &frame, UINT64_MAX);
	uint64_t pixels = 0;
	for (size_t i = 0; i < frame.count; i++)
		pixels += (uint64_t)frame.rects[i].w * frame.rects[i].h;
	CHECK(region.count == 0);
	CHECK(pixels <= DESK * DESK);
}

/* ---- Input ---------------------------------------------------------------- */

static InputEvent event(SidecarEventType type, uint16_t x)
{
	const InputEvent ev = { type, x, 0, 0, true };
	return ev;
}

static void queue_keeps_only_the_newest_move(void)
{
	SidecarInputQueue queue = { 0 };
	InputEvent ev;
	for (uint16_t i = 0; i < 1000; i++)
	{
		ev = event(SIDECAR_EV_MOVE, i);
		CHECK(sidecar_input_push(&queue, &ev));
	}
	CHECK(queue.count == 1);
	ev = event(SIDECAR_EV_BUTTON, 5);
	sidecar_input_push(&queue, &ev);
	ev = event(SIDECAR_EV_MOVE, 2000);
	sidecar_input_push(&queue, &ev);
	/* The move before the click stays before it. */
	CHECK(sidecar_input_pop(&queue, &ev) && ev.type == SIDECAR_EV_MOVE && ev.x == 999);
	CHECK(sidecar_input_pop(&queue, &ev) && ev.type == SIDECAR_EV_BUTTON);
	CHECK(sidecar_input_pop(&queue, &ev) && ev.type == SIDECAR_EV_MOVE && ev.x == 2000);
	CHECK(!sidecar_input_pop(&queue, &ev));
	sidecar_input_free(&queue);
}

static void queue_refuses_rather_than_drops(void)
{
	SidecarInputQueue queue = { 0 };
	InputEvent ev;
	size_t pushed = 0;
	/* Start in the middle of the ring so growing has to unwrap it. */
	for (int i = 0; i < 100; i++)
	{
		ev = event(SIDECAR_EV_KEY, 0);
		sidecar_input_push(&queue, &ev);
		sidecar_input_pop(&queue, &ev);
	}
	for (;;)
	{
		ev = event(SIDECAR_EV_KEY, (uint16_t)pushed);
		if (!sidecar_input_push(&queue, &ev))
			break;
		pushed++;
	}
	CHECK(pushed == INPUT_QUEUE_MAX);
	size_t popped = 0;
	while (sidecar_input_pop(&queue, &ev))
	{
		if (ev.x != (uint16_t)popped)
			break;
		popped++;
	}
	CHECK(popped == pushed);
	sidecar_input_free(&queue);
}

static void parser_reads_every_command(void)
{
	SidecarLine line = sidecar_parse_line("mv 10 20\n");
	CHECK(line.kind == SIDECAR_LINE_EVENT && line.event.type == SIDECAR_EV_MOVE);
	CHECK(line.event.x == 10 && line.event.y == 20);
	line = sidecar_parse_line("mu 1 2 4\n");
	CHECK(line.event.type == SIDECAR_EV_BUTTON && !line.event.down && line.event.value == 4);
	line = sidecar_parse_line("mw 1 2 -120\n");
	CHECK(line.event.type == SIDECAR_EV_WHEEL && line.event.value == -120);
	line = sidecar_parse_line("kd 72 1\n");
	CHECK(line.event.type == SIDECAR_EV_KEY && line.event.down && line.event.x == 72);
	CHECK(line.event.y == 1);
	line = sidecar_parse_line("uc 1 233\n");
	CHECK(line.event.type == SIDECAR_EV_UNICODE && line.event.down && line.event.x == 233);
	line = sidecar_parse_line("ks 6\n");
	CHECK(line.event.type == SIDECAR_EV_LOCKS && line.event.x == 6);
	line = sidecar_parse_line("rs 1921 1080 150\n");
	CHECK(line.event.type == SIDECAR_EV_RESIZE && line.event.x == 1920 && line.event.y == 1080);
	CHECK(line.event.value == 150);
	line = sidecar_parse_line("ak 4294967295\n");
	CHECK(line.kind == SIDECAR_LINE_ACK && line.a == UINT32_MAX);
	line = sidecar_parse_line("ca 2 1\n");
	CHECK(line.kind == SIDECAR_LINE_CERT && line.a == 2 && line.b == 1);
}

static void parser_refuses_everything_else(void)
{
	static const char* const bad[] = {
		"",          "\n",         "mv\n",           "mv 1\n",          "mv 1 2 3\n",
		"mv a 2\n",  "mv -1 2\n",  "mv 65536 2\n",   "md 1 2 5\n",      "mw 1 2 256\n",
		"kd 256 0\n", "kd 1 2\n",  "ks 8\n",         "rs 199 800 100\n", "rs 800 600\n",
		"rs 800 600 99\n", "rs 800 600 501\n", "ak 0\n", "ca 1 2\n",      "ca 0 1\n",
		"xx 1 2\n",  "mv  1 2\n",  "ak 99999999999999999999\n"
	};
	for (size_t i = 0; i < sizeof(bad) / sizeof(bad[0]); i++)
	{
		if (sidecar_parse_line(bad[i]).kind == SIDECAR_LINE_INVALID)
			continue;
		fprintf(stderr, "accepted: %s", bad[i]);
		failures++;
	}
}

static void device_scale_is_one_the_protocol_allows(void)
{
	CHECK(sidecar_device_scale(100) == 100 && sidecar_device_scale(125) == 100);
	CHECK(sidecar_device_scale(150) == 140 && sidecar_device_scale(175) == 140);
	CHECK(sidecar_device_scale(200) == 180 && sidecar_device_scale(500) == 180);
}

/* ---- Pixels --------------------------------------------------------------- */

static void rows_become_opaque_rgba(void)
{
	const uint8_t bgra[8] = { 1, 2, 3, 0, 40, 50, 60, 9 };
	const uint8_t rgba[8] = { 3, 2, 1, 255, 60, 50, 40, 255 };
	uint8_t out[8];
	sidecar_copy_row_rgba(out, bgra, 2);
	CHECK(memcmp(out, rgba, sizeof(out)) == 0);
}

static void pointer_alpha_comes_from_the_mask_when_missing(void)
{
	/* 2x2, bottom-up: the bottom row is all visible, the top row only on the
	 * right. */
	const uint8_t mask[4] = { 0x00, 0x00, 0x80, 0x00 };
	uint8_t rgba[16] = { 0 };
	sidecar_fill_pointer_alpha(rgba, 2, 2, mask, sizeof(mask));
	CHECK(rgba[3] == 0 && rgba[7] == 255 && rgba[11] == 255 && rgba[15] == 255);

	uint8_t real[16] = { 0 };
	real[3] = 7; /* has an alpha channel: leave it alone */
	sidecar_fill_pointer_alpha(real, 2, 2, mask, sizeof(mask));
	CHECK(real[3] == 7 && real[7] == 0);

	uint8_t cut[16] = { 0 };
	sidecar_fill_pointer_alpha(cut, 2, 2, mask, 3);
	CHECK(cut[7] == 0);
}

int main(void)
{
	region_clips_to_the_desktop();
	region_joins_tiles_and_drops_covered_rects();
	region_never_loses_changes();
	region_never_sends_more_than_it_spans();
	queue_keeps_only_the_newest_move();
	queue_refuses_rather_than_drops();
	parser_reads_every_command();
	parser_refuses_everything_else();
	device_scale_is_one_the_protocol_allows();
	rows_become_opaque_rgba();
	pointer_alpha_comes_from_the_mask_when_missing();
	if (failures)
		fprintf(stderr, "%d checks failed\n", failures);
	else
		printf("all sidecar tests passed\n");
	return failures ? 1 : 0;
}
