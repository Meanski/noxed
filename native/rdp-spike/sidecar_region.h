/*
 * The part of the desktop that changed since the last frame, as a bounded list
 * of rectangles. While the app is still painting earlier frames, new changes
 * merge in here instead of piling up as messages, so whatever is sent next is
 * always the newest screen contents. Plain C with no FreeRDP dependency.
 */
#ifndef NOXED_RDP_SIDECAR_REGION_H
#define NOXED_RDP_SIDECAR_REGION_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/* rdp.ts refuses frames with more rectangles than this. */
#define REGION_MAX_RECTS 64

typedef struct
{
	uint32_t x;
	uint32_t y;
	uint32_t w;
	uint32_t h;
} SidecarRect;

typedef struct
{
	SidecarRect rects[REGION_MAX_RECTS];
	size_t count;
} SidecarRegion;

void sidecar_region_clear(SidecarRegion* region);

/* Adds a rectangle, clipped to a deskW x deskH desktop. Never loses area: when
 * the list is full the rectangle is merged into a neighbour. */
void sidecar_region_add(SidecarRegion* region, int32_t x, int32_t y, int32_t w, int32_t h,
                        uint32_t deskW, uint32_t deskH);

/* Moves up to maxPixels worth of rectangles into `out`, splitting a rectangle
 * by rows if it has to. What doesn't fit stays in `region`. The result never
 * covers more pixels than the region's bounding box. */
void sidecar_region_take(SidecarRegion* region, SidecarRegion* out, uint64_t maxPixels);

#endif
