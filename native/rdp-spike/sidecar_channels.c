/*
 * Virtual channels for the noxed RDP sidecar: text clipboard (cliprdr,
 * MS-RDPECLIP) and live resize (Display Control, MS-RDPEDISP). Both are
 * optional: a server (or a FreeRDP build) without them leaves the session
 * working, just without clipboard sync, and rdp.ts' renderer scales the canvas
 * when the desktop size can't follow the pane.
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "sidecar.h"

#include <freerdp/event.h>
#include <freerdp/channels/cliprdr.h>
#include <freerdp/channels/disp.h>
#include <winpr/string.h>
#include <winpr/sysinfo.h>
#include <winpr/user.h>

/* MS-RDPEDISP: clients should not send layouts in quick succession; the
 * server re-activates the session for each one. xfreerdp waits 500 ms too. */
#define RESIZE_MIN_INTERVAL_MS 500

BOOL sidecar_shared_init(SidecarShared* s)
{
	InitializeCriticalSection(&s->lock);
	s->wake = CreateEvent(NULL, TRUE, FALSE, NULL);
	return s->wake != NULL;
}

/* The lock and wake event are deliberately left alive: the stdin reader is a
 * daemon thread that may still be blocked in fgets until the process exits. */
void sidecar_shared_free(SidecarShared* s)
{
	EnterCriticalSection(&s->lock);
	sidecar_input_free(&s->input);
	free(s->localPending);
	free(s->remotePending);
	free(s->localText);
	s->localPending = NULL;
	s->remotePending = NULL;
	s->localText = NULL;
	s->acceptInput = FALSE;
	LeaveCriticalSection(&s->lock);
}

/* ---- Clipboard ------------------------------------------------------------
 *
 * Text only (CF_UNICODETEXT). Session → local: on every server format list
 * that offers text we fetch it at once and queue it for stdout. Local →
 * session: a "ct" stdin command leaves UTF-8 in localPending; the main thread
 * converts it, keeps it as localText and announces it with a format list; the
 * server then asks for the data when something in the session pastes. */

static UINT clip_send_format_list(CliprdrClientContext* cliprdr, BOOL haveText)
{
	CLIPRDR_FORMAT format = { 0 };
	format.formatId = CF_UNICODETEXT;
	CLIPRDR_FORMAT_LIST list = { 0 };
	list.common.msgType = CB_FORMAT_LIST;
	list.numFormats = haveText ? 1 : 0;
	list.formats = haveText ? &format : NULL;
	return cliprdr->ClientFormatList(cliprdr, &list);
}

static UINT clip_server_capabilities(CliprdrClientContext* cliprdr,
                                     const CLIPRDR_CAPABILITIES* capabilities)
{
	(void)cliprdr;
	(void)capabilities;
	return CHANNEL_RC_OK;
}

static UINT clip_monitor_ready(CliprdrClientContext* cliprdr, const CLIPRDR_MONITOR_READY* ready)
{
	(void)ready;
	SidecarShared* s = &((SidecarContext*)cliprdr->custom)->shared;

	CLIPRDR_GENERAL_CAPABILITY_SET general = { 0 };
	general.capabilitySetType = CB_CAPSTYPE_GENERAL;
	general.capabilitySetLength = CB_CAPSTYPE_GENERAL_LEN;
	general.version = CB_CAPS_VERSION_2;
	general.generalFlags = CB_USE_LONG_FORMAT_NAMES;
	CLIPRDR_CAPABILITIES caps = { 0 };
	caps.cCapabilitiesSets = 1;
	caps.capabilitySets = (CLIPRDR_CAPABILITY_SET*)&general;
	const UINT rc = cliprdr->ClientCapabilities(cliprdr, &caps);
	if (rc != CHANNEL_RC_OK)
		return rc;

	/* Read localText and publish clipReady in one step, so text that arrives
	 * meanwhile is announced either here or by the main thread. */
	EnterCriticalSection(&s->lock);
	const BOOL haveText = s->localText != NULL;
	s->clipReady = TRUE;
	LeaveCriticalSection(&s->lock);
	return clip_send_format_list(cliprdr, haveText);
}

static UINT clip_server_format_list(CliprdrClientContext* cliprdr, const CLIPRDR_FORMAT_LIST* list)
{
	SidecarShared* s = &((SidecarContext*)cliprdr->custom)->shared;

	CLIPRDR_FORMAT_LIST_RESPONSE response = { 0 };
	response.common.msgType = CB_FORMAT_LIST_RESPONSE;
	response.common.msgFlags = CB_RESPONSE_OK;
	const UINT rc = cliprdr->ClientFormatListResponse(cliprdr, &response);
	if (rc != CHANNEL_RC_OK)
		return rc;

	/* The session owns the clipboard now; stop offering older local text. */
	EnterCriticalSection(&s->lock);
	free(s->localText);
	s->localText = NULL;
	s->localTextBytes = 0;
	LeaveCriticalSection(&s->lock);

	for (UINT32 i = 0; i < list->numFormats; i++)
	{
		if (list->formats[i].formatId != CF_UNICODETEXT)
			continue;
		CLIPRDR_FORMAT_DATA_REQUEST request = { 0 };
		request.common.msgType = CB_FORMAT_DATA_REQUEST;
		request.requestedFormatId = CF_UNICODETEXT;
		return cliprdr->ClientFormatDataRequest(cliprdr, &request);
	}
	return CHANNEL_RC_OK;
}

static UINT clip_server_format_list_response(CliprdrClientContext* cliprdr,
                                             const CLIPRDR_FORMAT_LIST_RESPONSE* response)
{
	(void)cliprdr;
	(void)response;
	return CHANNEL_RC_OK;
}

static UINT clip_server_format_data_request(CliprdrClientContext* cliprdr,
                                            const CLIPRDR_FORMAT_DATA_REQUEST* request)
{
	SidecarShared* s = &((SidecarContext*)cliprdr->custom)->shared;
	BYTE* copy = NULL;
	size_t bytes = 0;

	/* Copy out so the lock isn't held across the channel send. */
	if (request->requestedFormatId == CF_UNICODETEXT)
	{
		EnterCriticalSection(&s->lock);
		if (s->localText && (copy = malloc(s->localTextBytes)))
		{
			memcpy(copy, s->localText, s->localTextBytes);
			bytes = s->localTextBytes;
		}
		LeaveCriticalSection(&s->lock);
	}

	CLIPRDR_FORMAT_DATA_RESPONSE response = { 0 };
	response.common.msgType = CB_FORMAT_DATA_RESPONSE;
	response.common.msgFlags = copy ? CB_RESPONSE_OK : CB_RESPONSE_FAIL;
	response.common.dataLen = (UINT32)bytes;
	response.requestedFormatData = copy;
	const UINT rc = cliprdr->ClientFormatDataResponse(cliprdr, &response);
	free(copy);
	return rc;
}

static UINT clip_server_format_data_response(CliprdrClientContext* cliprdr,
                                             const CLIPRDR_FORMAT_DATA_RESPONSE* response)
{
	SidecarShared* s = &((SidecarContext*)cliprdr->custom)->shared;
	if (!(response->common.msgFlags & CB_RESPONSE_OK) || !response->requestedFormatData)
		return CHANNEL_RC_OK;

	/* Every UTF-16 code unit becomes at least one UTF-8 byte, so text over
	 * twice the cap (plus its terminator) can never fit after conversion. */
	const size_t bytes = response->common.dataLen;
	if (bytes < sizeof(WCHAR) || bytes > 2 * (size_t)SIDECAR_CLIPBOARD_MAX_BYTES + sizeof(WCHAR))
	{
		if (bytes > sizeof(WCHAR))
			fprintf(stderr, "sidecar: remote clipboard text too large (%zu bytes), not copied\n",
			        bytes);
		return CHANNEL_RC_OK;
	}

	/* The channel buffer carries no alignment guarantee for WCHAR reads. */
	const size_t wlen = bytes / sizeof(WCHAR);
	WCHAR* aligned = malloc(wlen * sizeof(WCHAR));
	if (!aligned)
		return CHANNEL_RC_NO_MEMORY;
	memcpy(aligned, response->requestedFormatData, wlen * sizeof(WCHAR));
	size_t utf8Len = 0;
	char* utf8 = ConvertWCharNToUtf8Alloc(aligned, wlen, &utf8Len);
	free(aligned);
	if (!utf8)
		return CHANNEL_RC_OK;
	if (utf8Len == 0 || utf8Len > SIDECAR_CLIPBOARD_MAX_BYTES)
	{
		if (utf8Len)
			fprintf(stderr, "sidecar: remote clipboard text too large (%zu bytes), not copied\n",
			        utf8Len);
		free(utf8);
		return CHANNEL_RC_OK;
	}

	EnterCriticalSection(&s->lock);
	free(s->remotePending);
	s->remotePending = utf8;
	s->remotePendingLen = utf8Len;
	LeaveCriticalSection(&s->lock);
	SetEvent(s->wake);
	return CHANNEL_RC_OK;
}

void sidecar_clipboard_announce_local(SidecarContext* ctx)
{
	SidecarShared* s = &ctx->shared;

	EnterCriticalSection(&s->lock);
	char* utf8 = s->localPending;
	const size_t len = s->localPendingLen;
	s->localPending = NULL;
	s->localPendingLen = 0;
	LeaveCriticalSection(&s->lock);
	if (!utf8)
		return;

	size_t wlen = 0;
	WCHAR* text = ConvertUtf8NToWCharAlloc(utf8, len, &wlen);
	free(utf8);
	if (!text)
		return;

	EnterCriticalSection(&s->lock);
	free(s->localText);
	s->localText = text;
	s->localTextBytes = (wlen + 1) * sizeof(WCHAR); /* CF_UNICODETEXT includes the terminator */
	CliprdrClientContext* cliprdr = s->clipReady ? s->cliprdr : NULL;
	LeaveCriticalSection(&s->lock);

	if (cliprdr && clip_send_format_list(cliprdr, TRUE) != CHANNEL_RC_OK)
		fprintf(stderr, "sidecar: failed to announce clipboard text\n");
}

void sidecar_clipboard_flush_remote(SidecarContext* ctx)
{
	/* While stdout is stuck only the newest text waits. */
	if (!sidecar_writer_idle(&ctx->writer))
		return;

	SidecarShared* s = &ctx->shared;
	EnterCriticalSection(&s->lock);
	char* text = s->remotePending;
	const size_t len = s->remotePendingLen;
	s->remotePending = NULL;
	s->remotePendingLen = 0;
	LeaveCriticalSection(&s->lock);
	if (!text)
		return;

	BYTE header[8];
	memcpy(header, "NXC1", 4);
	sidecar_write_u32_le(header + 4, (UINT32)len);
	if (!sidecar_writer_send(&ctx->writer, header, sizeof(header), (const BYTE*)text, len))
		fprintf(stderr, "sidecar: out of memory, clipboard text not copied\n");
	free(text);
}

/* ---- Display Control ------------------------------------------------------ */

static UINT disp_caps(DispClientContext* disp, UINT32 maxNumMonitors, UINT32 maxAreaFactorA,
                      UINT32 maxAreaFactorB)
{
	(void)maxNumMonitors;
	SidecarShared* s = &((SidecarContext*)disp->custom)->shared;
	EnterCriticalSection(&s->lock);
	s->dispReady = TRUE;
	/* Each factor is at most 8192, so the product fits in 32 bits. */
	s->dispMaxArea = maxAreaFactorA * maxAreaFactorB;
	LeaveCriticalSection(&s->lock);
	SetEvent(s->wake); /* a resize may have been waiting for the caps */
	return CHANNEL_RC_OK;
}

/* A desktop's size in mm if its pixels were as large as `scale` says (96 dpi at
 * 100%), clamped to the range servers accept. */
static UINT32 physical_mm(UINT32 pixels, UINT32 scale)
{
	const UINT32 mm = (UINT32)(((UINT64)pixels * 2540) / (96 * (UINT64)scale));
	return mm < 10 ? 10 : (mm > 10000 ? 10000 : mm);
}

BOOL sidecar_apply_geometry(rdpSettings* settings, UINT32 w, UINT32 h, UINT32 scale)
{
	return freerdp_settings_set_uint32(settings, FreeRDP_DesktopWidth, w) &&
	       freerdp_settings_set_uint32(settings, FreeRDP_DesktopHeight, h) &&
	       freerdp_settings_set_uint32(settings, FreeRDP_DesktopPhysicalWidth,
	                                   physical_mm(w, scale)) &&
	       freerdp_settings_set_uint32(settings, FreeRDP_DesktopPhysicalHeight,
	                                   physical_mm(h, scale)) &&
	       freerdp_settings_set_uint32(settings, FreeRDP_DesktopScaleFactor, scale) &&
	       freerdp_settings_set_uint32(settings, FreeRDP_DeviceScaleFactor,
	                                   sidecar_device_scale(scale));
}

static void report_display_control(SidecarContext* ctx, BOOL available)
{
	BYTE message[8];
	memcpy(message, "NXD1", 4);
	sidecar_write_u32_le(message + 4, available ? 1 : 0);
	if (sidecar_writer_send(&ctx->writer, message, sizeof(message), NULL, 0))
		ctx->dispDeadline = 0;
}

/* Sends the pending resize when allowed; returns the wait until it might be. */
static DWORD resize_pump(SidecarContext* ctx, DispClientContext* disp, UINT32 maxArea)
{
	if (!ctx->resizeW || !disp)
		return INFINITE; /* disp_caps wakes the loop if the channel comes up */

	const UINT32 w = ctx->resizeW;
	const UINT32 h = ctx->resizeH;
	const UINT32 scale = ctx->resizeScale;
	rdpSettings* settings = ctx->common.context.settings;
	if (w == freerdp_settings_get_uint32(settings, FreeRDP_DesktopWidth) &&
	    h == freerdp_settings_get_uint32(settings, FreeRDP_DesktopHeight) &&
	    scale == freerdp_settings_get_uint32(settings, FreeRDP_DesktopScaleFactor))
	{
		ctx->resizeW = ctx->resizeH = 0;
		return INFINITE;
	}
	if (maxArea && (UINT64)w * h > maxArea)
	{
		fprintf(stderr, "sidecar: %ux%u exceeds the server's display area limit\n", w, h);
		ctx->resizeW = ctx->resizeH = 0;
		return INFINITE;
	}

	const UINT64 now = GetTickCount64();
	if (ctx->lastResizeSent && now - ctx->lastResizeSent < RESIZE_MIN_INTERVAL_MS)
		return (DWORD)(RESIZE_MIN_INTERVAL_MS - (now - ctx->lastResizeSent));

	DISPLAY_CONTROL_MONITOR_LAYOUT layout = { 0 };
	layout.Flags = DISPLAY_CONTROL_MONITOR_PRIMARY;
	layout.Width = w;
	layout.Height = h;
	layout.PhysicalWidth = physical_mm(w, scale);
	layout.PhysicalHeight = physical_mm(h, scale);
	layout.Orientation = freerdp_settings_get_uint16(settings, FreeRDP_DesktopOrientation);
	layout.DesktopScaleFactor = scale;
	layout.DeviceScaleFactor = sidecar_device_scale(scale);

	ctx->lastResizeSent = now;
	ctx->resizeW = ctx->resizeH = 0;
	/* The server answers a size change by re-activating the session, which
	 * updates the desktop size settings; nothing reports the scale back, so
	 * remember what was asked for. */
	if (disp->SendMonitorLayout(disp, 1, &layout) != CHANNEL_RC_OK ||
	    !freerdp_settings_set_uint32(settings, FreeRDP_DesktopScaleFactor, scale))
		fprintf(stderr, "sidecar: display resize to %ux%u failed\n", w, h);
	return INFINITE;
}

DWORD sidecar_display_pump(SidecarContext* ctx)
{
	SidecarShared* s = &ctx->shared;
	EnterCriticalSection(&s->lock);
	DispClientContext* disp = s->dispReady ? s->disp : NULL;
	const UINT32 maxArea = s->dispMaxArea;
	LeaveCriticalSection(&s->lock);

	DWORD wait = INFINITE;
	if (ctx->dispDeadline)
	{
		const UINT64 now = GetTickCount64();
		if (disp || now >= ctx->dispDeadline)
			report_display_control(ctx, disp != NULL);
		else
			wait = (DWORD)(ctx->dispDeadline - now);
	}
	const DWORD resizeWait = resize_pump(ctx, disp, maxArea);
	return resizeWait < wait ? resizeWait : wait;
}

/* ---- Channel lifecycle ----------------------------------------------------- */

static void on_channel_connected(void* context, const ChannelConnectedEventArgs* e)
{
	SidecarContext* ctx = (SidecarContext*)context;
	SidecarShared* s = &ctx->shared;

	if (strcmp(e->name, CLIPRDR_SVC_CHANNEL_NAME) == 0)
	{
		CliprdrClientContext* cliprdr = (CliprdrClientContext*)e->pInterface;
		cliprdr->custom = ctx;
		cliprdr->ServerCapabilities = clip_server_capabilities;
		cliprdr->MonitorReady = clip_monitor_ready;
		cliprdr->ServerFormatList = clip_server_format_list;
		cliprdr->ServerFormatListResponse = clip_server_format_list_response;
		cliprdr->ServerFormatDataRequest = clip_server_format_data_request;
		cliprdr->ServerFormatDataResponse = clip_server_format_data_response;
		EnterCriticalSection(&s->lock);
		s->cliprdr = cliprdr;
		LeaveCriticalSection(&s->lock);
	}
	else if (strcmp(e->name, DISP_DVC_CHANNEL_NAME) == 0)
	{
		DispClientContext* disp = (DispClientContext*)e->pInterface;
		disp->custom = ctx;
		disp->DisplayControlCaps = disp_caps;
		EnterCriticalSection(&s->lock);
		s->disp = disp;
		LeaveCriticalSection(&s->lock);
	}
	else
	{
		freerdp_client_OnChannelConnectedEventHandler(context, e);
	}
}

static void on_channel_disconnected(void* context, const ChannelDisconnectedEventArgs* e)
{
	SidecarShared* s = &((SidecarContext*)context)->shared;

	if (strcmp(e->name, CLIPRDR_SVC_CHANNEL_NAME) == 0)
	{
		EnterCriticalSection(&s->lock);
		s->cliprdr = NULL;
		s->clipReady = FALSE;
		LeaveCriticalSection(&s->lock);
	}
	else if (strcmp(e->name, DISP_DVC_CHANNEL_NAME) == 0)
	{
		EnterCriticalSection(&s->lock);
		s->disp = NULL;
		s->dispReady = FALSE;
		LeaveCriticalSection(&s->lock);
	}
	else
	{
		freerdp_client_OnChannelDisconnectedEventHandler(context, e);
	}
}

BOOL sidecar_channels_subscribe(rdpContext* context)
{
	return PubSub_SubscribeChannelConnected(context->pubSub, on_channel_connected) >= 0 &&
	       PubSub_SubscribeChannelDisconnected(context->pubSub, on_channel_disconnected) >= 0;
}
