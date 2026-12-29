#include "sidecar_region.h"

static uint64_t area(const SidecarRect* r)
{
	return (uint64_t)r->w * r->h;
}

static bool contains(const SidecarRect* outer, const SidecarRect* inner)
{
	return inner->x >= outer->x && inner->y >= outer->y &&
	       inner->x + inner->w <= outer->x + outer->w && inner->y + inner->h <= outer->y + outer->h;
}

static SidecarRect bounds(const SidecarRect* a, const SidecarRect* b)
{
	const uint32_t left = a->x < b->x ? a->x : b->x;
	const uint32_t top = a->y < b->y ? a->y : b->y;
	const uint32_t right = a->x + a->w > b->x + b->w ? a->x + a->w : b->x + b->w;
	const uint32_t bottom = a->y + a->h > b->y + b->h ? a->y + a->h : b->y + b->h;
	const SidecarRect r = { left, top, right - left, bottom - top };
	return r;
}

static void remove_at(SidecarRegion* region, size_t i)
{
	region->rects[i] = region->rects[--region->count];
}

void sidecar_region_clear(SidecarRegion* region)
{
	region->count = 0;
}

static void insert(SidecarRegion* region, SidecarRect rect)
{
	/* Join it with any rectangle whose bounding box costs no extra pixels
	 * (covering, covered, or lined up next to each other, like the tiles a
	 * server paints a window with). A join can enable another, so start over. */
	for (size_t i = 0; i < region->count;)
	{
		const SidecarRect* other = &region->rects[i];
		if (contains(other, &rect))
			return;
		const SidecarRect joined = bounds(other, &rect);
		if (area(&joined) <= area(other) + area(&rect))
		{
			rect = joined;
			remove_at(region, i);
			i = 0;
			continue;
		}
		i++;
	}

	if (region->count < REGION_MAX_RECTS)
	{
		region->rects[region->count++] = rect;
		return;
	}

	size_t best = 0;
	uint64_t bestGrowth = UINT64_MAX;
	for (size_t i = 0; i < region->count; i++)
	{
		const SidecarRect joined = bounds(&region->rects[i], &rect);
		const uint64_t growth = area(&joined) - area(&region->rects[i]);
		if (growth < bestGrowth)
		{
			bestGrowth = growth;
			best = i;
		}
	}
	region->rects[best] = bounds(&region->rects[best], &rect);
}

void sidecar_region_add(SidecarRegion* region, int32_t x, int32_t y, int32_t w, int32_t h,
                        uint32_t deskW, uint32_t deskH)
{
	int64_t left = x;
	int64_t top = y;
	int64_t right = left + w;
	int64_t bottom = top + h;
	if (w <= 0 || h <= 0)
		return;
	if (left < 0)
		left = 0;
	if (top < 0)
		top = 0;
	if (right > deskW)
		right = deskW;
	if (bottom > deskH)
		bottom = deskH;
	if (left >= right || top >= bottom)
		return;
	const SidecarRect rect = { (uint32_t)left, (uint32_t)top, (uint32_t)(right - left),
		                       (uint32_t)(bottom - top) };
	insert(region, rect);
}

void sidecar_region_take(SidecarRegion* region, SidecarRegion* out, uint64_t maxPixels)
{
	out->count = 0;
	if (region->count == 0)
		return;

	/* Overlapping rectangles can add up to more than the area they span. */
	SidecarRect box = region->rects[0];
	uint64_t total = 0;
	for (size_t i = 0; i < region->count; i++)
	{
		box = bounds(&box, &region->rects[i]);
		total += area(&region->rects[i]);
	}
	if (total > area(&box))
	{
		region->rects[0] = box;
		region->count = 1;
	}

	while (region->count > 0)
	{
		SidecarRect* rect = &region->rects[region->count - 1];
		if (area(rect) <= maxPixels)
		{
			maxPixels -= area(rect);
			out->rects[out->count++] = *rect;
			region->count--;
			continue;
		}
		const uint32_t rows = (uint32_t)(maxPixels / rect->w);
		if (rows > 0)
		{
			const SidecarRect part = { rect->x, rect->y, rect->w, rows };
			out->rects[out->count++] = part;
			rect->y += rows;
			rect->h -= rows;
		}
		return;
	}
}
