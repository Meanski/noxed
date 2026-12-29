/*
 * Screen contents → stdout. FreeRDP decodes into its framebuffer and reports
 * which parts changed; those collect in `dirty` until the app can take another
 * frame, and the pixels are read out of the framebuffer only then.
 */

#include <string.h>

#include <freerdp/gdi/gdi.h>

#include "sidecar.h"
#include "sidecar_pixels.h"

/* Frames sent but not yet painted by the app. One can be on its way while
 * another is painted; more would only add delay. */
#define FRAMES_IN_FLIGHT 2

#define FRAME_HEADER_BYTES 24
#define RECT_BYTES 16
/* rdp.ts' cap for one frame's pixels. What doesn't fit goes in the next. */
#define FRAME_MAX_PIXELS (64u * 1024u * 1024u / 4u)

BOOL sidecar_end_paint(rdpContext* context)
{
	SidecarContext* ctx = (SidecarContext*)context;
	rdpGdi* gdi = context->gdi;
	if (!gdi || !gdi->primary_buffer || !gdi->primary)
		return TRUE;

	const UINT32 deskW = (UINT32)gdi->width;
	const UINT32 deskH = (UINT32)gdi->height;
	HGDI_DC hdc = gdi->primary->hdc;
	HGDI_WND hwnd = hdc ? hdc->hwnd : NULL;
	if (!hwnd)
	{
		sidecar_region_add(&ctx->dirty, 0, 0, gdi->width, gdi->height, deskW, deskH);
		return TRUE;
	}

	if (hwnd->ninvalid >= 1 && hwnd->cinvalid)
	{
		for (INT32 i = 0; i < hwnd->ninvalid; i++)
		{
			const GDI_RGN* r = &hwnd->cinvalid[i];
			sidecar_region_add(&ctx->dirty, r->x, r->y, r->w, r->h, deskW, deskH);
		}
	}
	else if (hwnd->invalid && !hwnd->invalid->null)
	{
		const GDI_RGN* r = hwnd->invalid;
		sidecar_region_add(&ctx->dirty, r->x, r->y, r->w, r->h, deskW, deskH);
	}

	/* Mark the region clean so FreeRDP doesn't re-report the same rects. */
	if (hwnd->invalid)
		hwnd->invalid->null = TRUE;
	hwnd->ninvalid = 0;
	return TRUE;
}

/* A live resize (Display Control) or a server-initiated one re-activates the
 * session with a new desktop size; the GDI framebuffer has to follow it before
 * the next paint. The new framebuffer starts out black and so does the app's
 * canvas, so whatever was dirty in the old one no longer matters. */
BOOL sidecar_desktop_resize(rdpContext* context)
{
	SidecarContext* ctx = (SidecarContext*)context;
	rdpSettings* settings = context->settings;
	sidecar_region_clear(&ctx->dirty);
	const BOOL ok =
	    gdi_resize(context->gdi, freerdp_settings_get_uint32(settings, FreeRDP_DesktopWidth),
	               freerdp_settings_get_uint32(settings, FreeRDP_DesktopHeight));
	/* gdi_resize ends an open paint, which reports the old framebuffer. */
	sidecar_region_clear(&ctx->dirty);
	return ok;
}

void sidecar_frame_pump(SidecarContext* ctx)
{
	const rdpGdi* gdi = ctx->common.context.gdi;
	if (ctx->dirty.count == 0 || !gdi || !gdi->primary_buffer)
		return;

	EnterCriticalSection(&ctx->shared.lock);
	const UINT32 acked = ctx->shared.framesAcked;
	LeaveCriticalSection(&ctx->shared.lock);
	/* Unsigned difference, so it holds when the counter wraps. */
	if (ctx->framesSent - acked >= FRAMES_IN_FLIGHT || !sidecar_writer_frame_free(&ctx->writer))
		return;

	SidecarRegion rest = ctx->dirty;
	SidecarRegion frame;
	sidecar_region_take(&rest, &frame, FRAME_MAX_PIXELS);
	size_t dataLen = 0;
	for (size_t i = 0; i < frame.count; i++)
		dataLen += (size_t)frame.rects[i].w * frame.rects[i].h * 4;

	const size_t headLen = FRAME_HEADER_BYTES + frame.count * RECT_BYTES;
	BYTE* out = sidecar_writer_frame_buffer(&ctx->writer, headLen + dataLen);
	if (!out)
		return; /* out of memory: still dirty, so the next pump tries again */
	ctx->dirty = rest;
	ctx->framesSent++;

	memcpy(out, "NXF3", 4);
	sidecar_write_u32_le(out + 4, ctx->framesSent);
	sidecar_write_u32_le(out + 8, (UINT32)gdi->width);
	sidecar_write_u32_le(out + 12, (UINT32)gdi->height);
	sidecar_write_u32_le(out + 16, (UINT32)frame.count);
	sidecar_write_u32_le(out + 20, (UINT32)dataLen);
	BYTE* pixels = out + headLen;
	for (size_t i = 0; i < frame.count; i++)
	{
		const SidecarRect* r = &frame.rects[i];
		BYTE* head = out + FRAME_HEADER_BYTES + i * RECT_BYTES;
		sidecar_write_u32_le(head, r->x);
		sidecar_write_u32_le(head + 4, r->y);
		sidecar_write_u32_le(head + 8, r->w);
		sidecar_write_u32_le(head + 12, r->h);
		for (UINT32 row = 0; row < r->h; row++)
		{
			const BYTE* src =
			    gdi->primary_buffer + (size_t)(r->y + row) * gdi->stride + (size_t)r->x * 4;
			sidecar_copy_row_rgba(pixels, src, r->w);
			pixels += (size_t)r->w * 4;
		}
	}
	sidecar_writer_send_frame(&ctx->writer, headLen + dataLen);
}
