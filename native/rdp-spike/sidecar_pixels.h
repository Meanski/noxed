/* Pixel conversions for frames and pointers. Plain C with no FreeRDP
 * dependency. */
#ifndef NOXED_RDP_SIDECAR_PIXELS_H
#define NOXED_RDP_SIDECAR_PIXELS_H

#include <stddef.h>
#include <stdint.h>

/* `w` BGRA pixels with an unused alpha → opaque RGBA, which is what a canvas
 * ImageData holds. */
void sidecar_copy_row_rgba(uint8_t* dst, const uint8_t* src, uint32_t w);

/* 32 bpp pointers from servers that leave the alpha channel empty carry their
 * shape in the AND mask alone (1 bpp, rows padded to 16 bits, bottom-up; a 0 bit
 * is a visible pixel). Fills in the alpha of such a w x h RGBA image; one that
 * uses its alpha is left as it is. */
void sidecar_fill_pointer_alpha(uint8_t* rgba, uint32_t w, uint32_t h, const uint8_t* andMask,
                                size_t andMaskLen);

#endif
