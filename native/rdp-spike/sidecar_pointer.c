/*
 * The server's pointer shapes → stdout, for the app to show as the local
 * cursor. FreeRDP keeps the server's pointer cache and hands each shape to
 * these callbacks; the pixels cross the pipe once per shape, later uses go by
 * id. Only the newest pointer is sent when several change in a row.
 *
 * Server-side pointer moves (SetPosition) are not forwarded: a web page can't
 * move the local pointer.
 */

#include <stdlib.h>
#include <string.h>

#include <freerdp/codec/color.h>
#include <freerdp/gdi/gdi.h>
#include <freerdp/graphics.h>

#include "sidecar.h"
#include "sidecar_pixels.h"

/* The largest pointer the protocol allows (large pointer capability). rdp.ts
 * refuses anything bigger. */
#define POINTER_MAX 384
#define POINTER_HEADER_BYTES 32

typedef struct s_sidecar_pointer
{
	rdpPointer pointer; /* must be first: FreeRDP allocates and casts it */
	BYTE* rgba;         /* NULL when the shape couldn't be decoded */
	BOOL blank;         /* nothing visible in it */
	UINT32 id;          /* slot + 1; 0 = no slot free */
	BOOL sent;
} SidecarPointer;

static BOOL pointer_new(rdpContext* context, rdpPointer* pointer)
{
	SidecarContext* ctx = (SidecarContext*)context;
	SidecarPointer* p = (SidecarPointer*)pointer;
	const UINT32 w = pointer->width;
	const UINT32 h = pointer->height;
	/* A shape we can't show is not worth ending the session over: it falls
	 * back to the default pointer in pointer_set. */
	if (w == 0 || h == 0 || w > POINTER_MAX || h > POINTER_MAX)
		return TRUE;
	BYTE* rgba = calloc((size_t)w * h, 4);
	if (!rgba)
		return TRUE;
	if (!freerdp_image_copy_from_pointer_data(
	        rgba, PIXEL_FORMAT_RGBA32, w * 4, 0, 0, w, h, pointer->xorMaskData,
	        pointer->lengthXorMask, pointer->andMaskData, pointer->lengthAndMask, pointer->xorBpp,
	        &context->gdi->palette))
	{
		free(rgba);
		return TRUE;
	}
	if (pointer->xorBpp == 32)
		sidecar_fill_pointer_alpha(rgba, w, h, pointer->andMaskData, pointer->lengthAndMask);

	p->rgba = rgba;
	p->blank = TRUE;
	for (size_t i = 0; i < (size_t)w * h && p->blank; i++)
		p->blank = rgba[i * 4 + 3] == 0;
	for (UINT32 slot = 0; slot < SIDECAR_POINTER_SLOTS; slot++)
	{
		if (ctx->pointerSlots[slot])
			continue;
		ctx->pointerSlots[slot] = 1;
		p->id = slot + 1;
		break;
	}
	return TRUE;
}

static void pointer_free(rdpContext* context, rdpPointer* pointer)
{
	SidecarContext* ctx = (SidecarContext*)context;
	SidecarPointer* p = (SidecarPointer*)pointer;
	if (p->id)
		ctx->pointerSlots[p->id - 1] = 0;
	free(p->rgba);
	p->rgba = NULL;
	if (ctx->pointer == p)
	{
		/* The server replaced the cache entry in use; it sets the new one next.
		 * Until then the app keeps showing what it has. */
		ctx->pointer = NULL;
		ctx->pointerChanged = FALSE;
	}
}

static void use_pointer(rdpContext* context, SidecarPointerKind kind, SidecarPointer* pointer)
{
	SidecarContext* ctx = (SidecarContext*)context;
	ctx->pointerKind = kind;
	ctx->pointer = pointer;
	ctx->pointerChanged = TRUE;
}

static BOOL pointer_set(rdpContext* context, rdpPointer* pointer)
{
	SidecarPointer* p = (SidecarPointer*)pointer;
	if (!p->rgba)
		use_pointer(context, SIDECAR_POINTER_DEFAULT, NULL);
	else if (p->blank)
		use_pointer(context, SIDECAR_POINTER_HIDDEN, NULL);
	else
		use_pointer(context, SIDECAR_POINTER_SHAPE, p);
	return TRUE;
}

static BOOL pointer_set_null(rdpContext* context)
{
	use_pointer(context, SIDECAR_POINTER_HIDDEN, NULL);
	return TRUE;
}

static BOOL pointer_set_default(rdpContext* context)
{
	use_pointer(context, SIDECAR_POINTER_DEFAULT, NULL);
	return TRUE;
}

static BOOL pointer_set_position(rdpContext* context, UINT32 x, UINT32 y)
{
	(void)context;
	(void)x;
	(void)y;
	return TRUE;
}

void sidecar_pointer_register(rdpContext* context)
{
	rdpPointer prototype = { 0 };
	prototype.size = sizeof(SidecarPointer);
	prototype.New = pointer_new;
	prototype.Free = pointer_free;
	prototype.Set = pointer_set;
	prototype.SetNull = pointer_set_null;
	prototype.SetDefault = pointer_set_default;
	prototype.SetPosition = pointer_set_position;
	graphics_register_pointer(context->graphics, &prototype);
}

void sidecar_pointer_pump(SidecarContext* ctx)
{
	/* One at a time: while stdout is stuck only the newest pointer waits. */
	if (!ctx->pointerChanged || !sidecar_writer_idle(&ctx->writer))
		return;

	BYTE header[POINTER_HEADER_BYTES] = { 0 };
	const BYTE* pixels = NULL;
	size_t len = 0;
	SidecarPointerKind kind = ctx->pointerKind;
	SidecarPointer* p = ctx->pointer;
	if (kind == SIDECAR_POINTER_SHAPE)
	{
		sidecar_write_u32_le(header + 8, p->id);
		if (p->sent && p->id)
		{
			kind = SIDECAR_POINTER_CACHED;
		}
		else
		{
			const UINT32 w = p->pointer.width;
			const UINT32 h = p->pointer.height;
			pixels = p->rgba;
			len = (size_t)w * h * 4;
			sidecar_write_u32_le(header + 12, w);
			sidecar_write_u32_le(header + 16, h);
			sidecar_write_u32_le(header + 20, p->pointer.xPos < w ? p->pointer.xPos : w - 1);
			sidecar_write_u32_le(header + 24, p->pointer.yPos < h ? p->pointer.yPos : h - 1);
			sidecar_write_u32_le(header + 28, (UINT32)len);
		}
	}
	memcpy(header, "NXP1", 4);
	sidecar_write_u32_le(header + 4, (UINT32)kind);
	if (!sidecar_writer_send(&ctx->writer, header, sizeof(header), pixels, len))
		return;
	if (p)
		p->sent = TRUE;
	ctx->pointerChanged = FALSE;
}
