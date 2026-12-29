#include "sidecar_pixels.h"

#include <string.h>

void sidecar_copy_row_rgba(uint8_t* dst, const uint8_t* src, uint32_t w)
{
	/* Whole pixels at a time so the compiler can vectorise it (every platform
	 * we build for is little-endian). */
	for (uint32_t i = 0; i < w; i++)
	{
		uint32_t v;
		memcpy(&v, src + (size_t)i * 4, 4);
		v = 0xFF000000u | ((v & 0xFFu) << 16) | (v & 0xFF00u) | ((v >> 16) & 0xFFu);
		memcpy(dst + (size_t)i * 4, &v, 4);
	}
}

void sidecar_fill_pointer_alpha(uint8_t* rgba, uint32_t w, uint32_t h, const uint8_t* andMask,
                                size_t andMaskLen)
{
	const size_t pixels = (size_t)w * h;
	for (size_t i = 0; i < pixels; i++)
		if (rgba[i * 4 + 3] != 0)
			return;

	const size_t stride = (((size_t)w + 15) / 16) * 2;
	if (!andMask || andMaskLen < stride * h)
		return;
	for (uint32_t y = 0; y < h; y++)
	{
		const uint8_t* row = andMask + stride * (h - 1 - y);
		for (uint32_t x = 0; x < w; x++)
			if (!(row[x / 8] & (0x80 >> (x % 8))))
				rgba[((size_t)y * w + x) * 4 + 3] = 0xFF;
	}
}
